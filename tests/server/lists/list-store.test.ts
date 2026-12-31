import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { CHAT_LIST_DAYS } from '@/shared/account';
import {
    ListStore,
    type ChatListEntry,
    type StoredCard
} from '@/server/lists/list-store';
import { UserStore, type User } from '@/server/auth/user-store';
import type { ListLink } from '@/server/lists/list-link';
import { openTestDatabase } from '../test-database';

const goldfish = { source: 'mtggoldfish', ref: '6906342' } as const;
const manabox = { source: 'manabox', ref: 'Qsjv6XwMQ_SynKoo3V-epw' } as const;
const DAY = 24 * 60 * 60_000;

const solRing: StoredCard = {
    name: 'Sol Ring',
    quantity: 2,
    finish: 'nonfoil',
    set: 'c21',
    collectorNumber: '263',
    scryfallId: '00000000-0000-0000-0000-000000000001',
    image: 'https://cards.scryfall.io/normal/front/0/0/sol-ring.jpg',
    usd: 1.5
};
const bonecrusher: StoredCard = {
    name: 'Bonecrusher Giant // Stomp',
    quantity: 1,
    finish: 'foil',
    variant: 'showcase',
    usd: 3,
    approxPrice: true
};

describe('ListStore', () => {
    let db: Database;
    let users: UserStore;
    let lists: ListStore;
    let alice: User;
    let bob: User;
    beforeEach(() => {
        db = openTestDatabase();
        users = new UserStore(db);
        lists = new ListStore(db);
        alice = users.login(
            { telegramId: 1, username: 'alice', displayName: 'Alice' },
            0
        );
        bob = users.login(
            { telegramId: 2, username: 'bob', displayName: 'Bob' },
            0
        );
    });

    // an approved list with cards, as after its first refresh
    const approved = (
        user: User,
        link: ListLink = goldfish,
        cards = [solRing]
    ) => {
        const list = lists.submit(user.id, link, 100)!;
        lists.review(list.id, 'approved', 200);
        lists.saveCards(list.id, { cards }, 300, 300 + DAY);
        return list;
    };

    test('a submitted list waits for review, off the refresh schedule', () => {
        expect(lists.submit(alice.id, goldfish, 100)).toEqual({
            id: expect.any(Number),
            userId: alice.id,
            source: 'mtggoldfish',
            ref: '6906342',
            title: null,
            status: 'pending',
            createdAt: 100,
            reviewedAt: null,
            editedAt: null,
            fetchedAt: null,
            nextFetchAt: null,
            lastError: null,
            failures: 0,
            cardCount: 0,
            usdRate: null,
            postUrl: null,
            chatTitle: null,
            postedAt: null
        });
        expect(lists.due(Number.MAX_SAFE_INTEGER)).toEqual([]);
    });

    test('a list can be submitted once, by anyone', () => {
        expect(lists.submit(alice.id, goldfish)).not.toBeNull();
        expect(lists.submit(alice.id, goldfish)).toBeNull();
        expect(lists.submit(bob.id, goldfish)).toBeNull();
        expect(
            lists.submit(bob.id, { source: 'manabox', ref: goldfish.ref })
        ).not.toBeNull();
    });

    test('ofUser: own lists only, newest first', () => {
        const first = lists.submit(alice.id, goldfish, 100)!;
        const second = lists.submit(alice.id, manabox, 200)!;
        lists.submit(bob.id, { source: 'mtggoldfish', ref: '1' }, 300);
        expect(lists.ofUser(alice.id).map((l) => l.id)).toEqual([
            second.id,
            first.id
        ]);
        expect(lists.get(first.id)).toEqual(first);
        expect(lists.get(999)).toBeNull();
    });

    test('remove: only the owner can delete a list, and its cards go with it', () => {
        const list = approved(alice);
        expect(lists.remove(list.id, bob.id)).toBe(false);
        expect(lists.remove(list.id, alice.id)).toBe(true);
        expect(lists.get(list.id)).toBeNull();
        expect(db.query('SELECT * FROM list_cards').all()).toEqual([]);
    });

    test('moderation queue: pending lists, oldest first, with their owner', () => {
        const a = lists.submit(alice.id, goldfish, 200)!;
        const b = lists.submit(bob.id, manabox, 100)!;
        expect(
            lists.withStatus('pending').map((l) => [l.id, l.username])
        ).toEqual([
            [b.id, 'bob'],
            [a.id, 'alice']
        ]);
        lists.review(a.id, 'rejected', 300);
        expect(lists.withStatus('rejected')).toEqual([
            {
                ...a,
                status: 'rejected',
                reviewedAt: 300,
                username: 'alice',
                displayName: 'Alice',
                banned: false,
                joined: true,
                ownerUsdRate: null
            }
        ]);
        users.setBanned(alice.id, true);
        expect(lists.withStatus('rejected')[0]?.banned).toBe(true);
        expect(lists.review(999, 'approved')).toBe(false);
    });

    test('approval makes the list due at once; rejection takes it off the schedule', () => {
        const list = lists.submit(alice.id, goldfish, 100)!;
        expect(lists.review(list.id, 'approved', 200)).toBe(true);
        expect(lists.get(list.id)).toMatchObject({
            status: 'approved',
            reviewedAt: 200,
            nextFetchAt: 200
        });
        expect(lists.due(199)).toEqual([]);
        expect(lists.due(200).map((l) => l.id)).toEqual([list.id]);

        lists.review(list.id, 'rejected', 300);
        expect(lists.get(list.id)?.nextFetchAt).toBeNull();
        expect(lists.due(Number.MAX_SAFE_INTEGER)).toEqual([]);
    });

    test('due: most overdue first, up to the limit, not banned users', () => {
        const a = lists.submit(alice.id, goldfish, 0)!;
        const b = lists.submit(bob.id, manabox, 0)!;
        const c = lists.submit(
            alice.id,
            { source: 'mtggoldfish', ref: '7' },
            0
        )!;
        lists.review(a.id, 'approved', 300);
        lists.review(b.id, 'approved', 100);
        lists.review(c.id, 'approved', 200);
        expect(lists.due(1000).map((l) => l.id)).toEqual([b.id, c.id, a.id]);
        expect(lists.due(1000, 2).map((l) => l.id)).toEqual([b.id, c.id]);
        expect(lists.due(1000, 2, [b.id]).map((l) => l.id)).toEqual([
            c.id,
            a.id
        ]);
        users.setBanned(alice.id, true);
        expect(lists.due(1000).map((l) => l.id)).toEqual([b.id]);
    });

    test('refreshNow: approved lists become due now, those already due included; it returns them', () => {
        const a = approved(alice); // next read at 300 + DAY
        const b = approved(bob, manabox);
        const c = approved(alice, { source: 'mtggoldfish', ref: '7' });
        const pending = lists.submit(
            bob.id,
            { source: 'manabox', ref: 'p' },
            0
        )!;
        expect(lists.refreshNow([b.id, pending.id, 999], 1000)).toEqual([b.id]);
        expect(lists.get(b.id)?.nextFetchAt).toBe(1000);
        expect(lists.get(pending.id)?.nextFetchAt).toBeNull();
        expect(lists.due(1000).map((l) => l.id)).toEqual([b.id]);
        // b is already due and comes back too, at the time it was due: still first in line
        expect(lists.refreshNow('all', 2000)).toEqual([a.id, b.id, c.id]);
        expect(lists.get(b.id)?.nextFetchAt).toBe(1000);
        expect(lists.get(a.id)?.nextFetchAt).toBe(2000);
        expect(lists.due(2000).map((l) => l.id)).toEqual([b.id, a.id, c.id]);
        expect(lists.refreshNow([], 1000)).toEqual([]);
    });

    test("refreshNow brings back a list that's due but wasn't read (an approval's read lost to a restart)", () => {
        const pending = lists.submit(alice.id, goldfish, 0)!;
        lists.review(pending.id, 'approved', 500); // due at 500; the server restarts before reading it
        expect(lists.refreshNow([pending.id], 9000)).toEqual([pending.id]);
        expect(lists.get(pending.id)?.nextFetchAt).toBe(500);
        expect(lists.dueList(pending.id, 9000)?.id).toBe(pending.id);
    });

    test("refreshNow and dueList leave banned users' lists alone", () => {
        const a = approved(alice);
        const b = approved(bob, manabox);
        users.setBanned(alice.id, true);
        expect(lists.refreshNow('all', 1000)).toEqual([b.id]);
        expect(lists.refreshNow([a.id], 1000)).toEqual([]);
        expect(lists.get(a.id)?.nextFetchAt).not.toBe(1000);
        expect(lists.dueList(b.id, 1000)?.id).toBe(b.id);
        expect(lists.dueList(b.id, 999)).toBeNull();
        expect(lists.dueList(a.id, Number.MAX_SAFE_INTEGER)).toBeNull();
        users.setBanned(alice.id, false);
        expect(lists.dueList(a.id, Number.MAX_SAFE_INTEGER)?.id).toBe(a.id);
    });

    test("exchange rates: an offer takes its list's rate, else its owner's; only the owner sets a list's", () => {
        const a = approved(alice);
        const b = approved(bob, manabox);
        const rates = () =>
            Object.fromEntries(
                lists.offers('Sol Ring').map((o) => [o.listId, o.usdRate])
            );
        expect(rates()).toEqual({ [a.id]: null, [b.id]: null });
        users.setUsdRate(alice.id, 42);
        expect(users.usdRate(alice.id)).toBe(42);
        expect(rates()).toEqual({ [a.id]: 42, [b.id]: null });
        expect(lists.setUsdRate(a.id, alice.id, 44.5)).toBe(true);
        expect(lists.setUsdRate(b.id, alice.id, 40)).toBe(false);
        expect(rates()).toEqual({ [a.id]: 44.5, [b.id]: null });
        expect(lists.get(a.id)?.usdRate).toBe(44.5);
        lists.setUsdRate(a.id, alice.id, null);
        expect(rates()).toEqual({ [a.id]: 42, [b.id]: null });
        users.setUsdRate(alice.id, null);
        expect(users.usdRate(alice.id)).toBeNull();
        expect(users.usdRate(999)).toBeNull();
        expect(() => users.setUsdRate(alice.id, 0)).toThrow(/CHECK/);
    });

    test('saveCards replaces the cards and records the refresh', () => {
        const list = approved(alice, manabox, [solRing, bonecrusher]);
        lists.saveCards(
            list.id,
            {
                title: 'Sell list',
                editedAt: 250,
                cards: [{ ...solRing, quantity: 4 }]
            },
            400,
            400 + DAY
        );
        expect(lists.get(list.id)).toMatchObject({
            title: 'Sell list',
            editedAt: 250,
            fetchedAt: 400,
            nextFetchAt: 400 + DAY,
            cardCount: 4
        });
        expect(lists.offers('Sol Ring').map((o) => o.quantity)).toEqual([4]);
        expect(lists.offers('Bonecrusher Giant')).toEqual([]);
    });

    test('a failure keeps the cards and counts up; the next success clears it', () => {
        const list = approved(alice);
        lists.saveFailure(list.id, 'unavailable', 1000);
        lists.saveFailure(list.id, 'unavailable', 2000);
        expect(lists.get(list.id)).toMatchObject({
            lastError: 'unavailable',
            failures: 2,
            fetchedAt: 300,
            nextFetchAt: 2000
        });
        expect(lists.offers('Sol Ring')).toHaveLength(1);

        lists.saveCards(list.id, { cards: [solRing] }, 3000, 3000 + DAY);
        expect(lists.get(list.id)).toMatchObject({
            lastError: null,
            failures: 0,
            fetchedAt: 3000,
            nextFetchAt: 3000 + DAY,
            cardCount: 2
        });
    });

    test('offers: what approved lists have of a card, cheapest first, with the list and its seller', () => {
        const a = approved(alice, goldfish, [solRing]);
        approved(bob, manabox, [
            { ...solRing, usd: 1, finish: 'etched' },
            bonecrusher
        ]);
        lists.submit(bob.id, { source: 'mtggoldfish', ref: '9' }); // pending: never searched
        expect(lists.offers('Sol Ring')[1]).toEqual({
            listId: a.id,
            source: 'mtggoldfish',
            ref: '6906342',
            title: null,
            fetchedAt: 300,
            username: 'alice',
            displayName: 'Alice',
            name: 'Sol Ring',
            quantity: 2,
            finish: 'nonfoil',
            set: 'c21',
            collectorNumber: '263',
            variant: null,
            image: 'https://cards.scryfall.io/normal/front/0/0/sol-ring.jpg',
            usd: 1.5,
            approxPrice: false,
            usdRate: null,
            postUrl: null,
            chatTitle: null,
            joined: true
        });
        expect(
            lists.offers('sol ring').map((o) => [o.username, o.usd])
        ).toEqual([
            ['bob', 1],
            ['alice', 1.5]
        ]);
    });

    test('offers: a double-faced card is found by its front face or its full name', () => {
        approved(alice, goldfish, [bonecrusher]);
        approved(bob, manabox, [
            { ...bonecrusher, name: 'Bonecrusher Giant', usd: undefined }
        ]);
        const found = (card: string, full?: string) =>
            lists
                .offers(card, full)
                .map((o) => [o.username, o.usd, o.approxPrice]);
        expect(
            found('Bonecrusher Giant', 'Bonecrusher Giant // Stomp')
        ).toEqual([
            ['alice', 3, true],
            ['bob', null, true]
        ]);
        expect(found('Bonecrusher Giant')).toEqual([['bob', null, true]]);
    });

    test('offers: rejected lists and banned sellers are left out', () => {
        const a = approved(alice);
        approved(bob, manabox);
        users.setBanned(bob.id, true);
        expect(lists.offers('Sol Ring').map((o) => o.username)).toEqual([
            'alice'
        ]);
        lists.review(a.id, 'rejected');
        expect(lists.offers('Sol Ring')).toEqual([]);
    });
});

describe('ListStore.importFromChat', () => {
    let db: Database;
    let users: UserStore;
    let lists: ListStore;
    const NOW = 1_000 * DAY;
    beforeEach(() => {
        db = openTestDatabase();
        users = new UserStore(db);
        lists = new ListStore(db);
    });

    const entry = (over: Partial<ChatListEntry> = {}): ChatListEntry => ({
        telegramId: 500,
        username: 'poster',
        displayName: 'Poster',
        link: goldfish,
        postUrl: 'https://t.me/mtgtradeukraine/10',
        chatTitle: 'Торговий майданчик MTG',
        postedAt: NOW - DAY,
        ...over
    });
    const userOf = (telegramId: number) =>
        db
            .query<
                { id: number; username: string; joined_at: number | null },
                [number]
            >('SELECT id, username, joined_at FROM users WHERE telegram_id = ?')
            .get(telegramId);
    // the list approved and read, as moderators would have it
    const approveAndRead = (id: number) => {
        lists.review(id, 'approved', NOW);
        lists.saveCards(id, { cards: [solRing] }, NOW, NOW + DAY);
    };

    test('a poster without a username is imported without one, and a username they had stays (ADR 0024)', () => {
        lists.importFromChat(
            [
                entry({
                    username: null,
                    postUrl: 'https://t.me/c/1523138310/10'
                })
            ],
            25,
            NOW
        );
        expect(userOf(500)?.username).toBeNull();
        expect(lists.withStatus('pending')[0]).toMatchObject({
            username: null,
            postUrl: 'https://t.me/c/1523138310/10'
        });

        lists.importFromChat(
            [entry({ telegramId: 600, username: 'known' })],
            25,
            NOW
        );
        lists.importFromChat(
            [
                entry({
                    telegramId: 600,
                    username: null,
                    link: { source: 'manabox', ref: 'other' }
                })
            ],
            25,
            NOW
        );
        expect(userOf(600)?.username).toBe('known');
    });

    test('a new poster becomes a user who has not signed in, and their list waits for review with its post', () => {
        expect(lists.importFromChat([entry()], 25, NOW)).toEqual({
            outcomes: ['added'],
            newUsers: 1,
            revived: []
        });
        const user = userOf(500)!;
        expect(user).toEqual({
            id: user.id,
            username: 'poster',
            joined_at: null
        });
        const [list] = lists.ofUser(user.id);
        expect(list).toMatchObject({
            source: 'mtggoldfish',
            ref: '6906342',
            status: 'pending',
            createdAt: NOW,
            postUrl: 'https://t.me/mtgtradeukraine/10',
            chatTitle: 'Торговий майданчик MTG',
            postedAt: NOW - DAY
        });
        expect(lists.withStatus('pending')[0]?.joined).toBe(false);
    });

    test('posting a list again keeps its latest post, and the poster their latest name', () => {
        lists.importFromChat([entry()], 25, NOW);
        const later = entry({
            username: 'renamed',
            postUrl: 'https://t.me/mtgtradeukraine/20',
            postedAt: NOW
        });
        const older = entry({
            postUrl: 'https://t.me/mtgtradeukraine/5',
            postedAt: NOW - 5 * DAY
        });
        expect(lists.importFromChat([later, older], 25, NOW)).toEqual({
            outcomes: ['reposted', 'reposted'],
            newUsers: 0,
            revived: []
        });
        const user = userOf(500)!;
        expect(user.username).toBe('renamed'); // whichever entry came last
        expect(lists.ofUser(user.id)).toMatchObject([
            { postUrl: 'https://t.me/mtgtradeukraine/20', postedAt: NOW }
        ]);
    });

    test('a new poster gets the name on their latest post, and the username last known', () => {
        const other = { source: 'mtggoldfish', ref: '7' } as const;
        lists.importFromChat(
            [
                entry({ username: null, displayName: 'New', postedAt: NOW }),
                entry({ username: 'mid', displayName: 'Mid', link: other }),
                entry({ username: 'old', postedAt: NOW - 5 * DAY })
            ],
            25,
            NOW
        );
        expect(userOf(500)?.username).toBe('mid');
        expect(lists.withStatus('pending')[0]?.displayName).toBe('New');
    });

    test('a new list whose post is already too old isn’t added, nor its poster, unless they signed in', () => {
        const old = { postedAt: NOW - CHAT_LIST_DAYS * DAY };
        expect(lists.importFromChat([entry(old)], 25, NOW)).toMatchObject({
            outcomes: ['expired'],
            newUsers: 0
        });
        expect(userOf(500)).toBeNull();
        users.login(
            { telegramId: 500, username: 'poster', displayName: 'Poster' },
            NOW
        );
        expect(lists.importFromChat([entry(old)], 25, NOW)).toMatchObject({
            outcomes: ['added']
        });
    });

    test('an approved list posted again after it expired is due at once; a live one isn’t', () => {
        lists.importFromChat([entry({ postedAt: NOW })], 25, NOW);
        const { id } = lists.ofUser(userOf(500)!.id)[0]!;
        approveAndRead(id);
        const repost = (at: number) =>
            lists.importFromChat([entry({ postedAt: at })], 25, at).revived;
        expect(repost(NOW + 1)).toEqual([]);
        expect(lists.get(id)?.nextFetchAt).toBe(NOW + DAY);

        const later = NOW + (CHAT_LIST_DAYS + 2) * DAY;
        lists.saveFailure(id, 'unavailable', later + DAY);
        expect(repost(later)).toEqual([id]);
        expect(lists.dueList(id, later)?.id).toBe(id);
        expect(repost(later)).toEqual([]);

        // one that isn't approved has nothing to read
        lists.review(id, 'rejected', later);
        expect(repost(later + (CHAT_LIST_DAYS + 2) * DAY)).toEqual([]);
    });

    test('skips posters who opted out or are banned, lists someone else has, and lists past the limit', () => {
        const alice = users.login(
            { telegramId: 1, username: 'alice', displayName: 'Alice' },
            0
        );
        lists.submit(alice.id, manabox, 0);
        lists.importFromChat([entry({ telegramId: 2 })], 25, NOW);
        users.setBanned(userOf(2)!.id, true);
        lists.importFromChat(
            [
                entry({
                    telegramId: 3,
                    link: { source: 'mtggoldfish', ref: '1' }
                })
            ],
            25,
            NOW
        );
        users.remove(userOf(3)!.id, NOW);

        const result = lists.importFromChat(
            [
                entry({
                    telegramId: 3,
                    link: { source: 'mtggoldfish', ref: '2' }
                }),
                entry({
                    telegramId: 2,
                    link: { source: 'mtggoldfish', ref: '3' }
                }),
                entry({ telegramId: 4, link: manabox }),
                entry({
                    telegramId: 4,
                    link: { source: 'mtggoldfish', ref: '5' }
                }),
                entry({
                    telegramId: 4,
                    link: { source: 'mtggoldfish', ref: '6' }
                })
            ],
            1,
            NOW
        );
        expect(result).toEqual({
            outcomes: ['opted-out', 'banned', 'taken', 'added', 'too-many'],
            newUsers: 1,
            revived: []
        });
        expect(lists.ofUser(alice.id)).toHaveLength(1);
    });

    test('a poster who has signed in gets their new list for review, keeps their name, and their own lists stay theirs (ADR 0025)', () => {
        const alice = users.login(
            { telegramId: 1, username: 'alice', displayName: 'Alice' },
            0
        );
        lists.submit(alice.id, manabox, 0);
        expect(
            lists.importFromChat(
                [
                    entry({
                        telegramId: 1,
                        username: 'renamed',
                        displayName: 'Renamed'
                    }),
                    entry({ telegramId: 1, link: manabox })
                ],
                25,
                NOW
            )
        ).toEqual({
            outcomes: ['added', 'reposted'],
            newUsers: 0,
            revived: []
        });
        expect(userOf(1)?.username).toBe('alice');
        expect(
            lists.ofUser(alice.id).map((l) => [l.source, l.status, l.postUrl])
        ).toEqual([
            ['mtggoldfish', 'pending', 'https://t.me/mtgtradeukraine/10'],
            ['manabox', 'pending', null]
        ]);
        expect(lists.withStatus('pending')[0]).toMatchObject({
            source: 'manabox',
            joined: true
        });
    });

    test('a list its owner deleted stays deleted until they post it again (ADR 0025)', () => {
        const alice = users.login(
            { telegramId: 500, username: 'poster', displayName: 'Poster' },
            0
        );
        const post = (postedAt: number, over: Partial<ChatListEntry> = {}) =>
            lists.importFromChat([entry({ postedAt, ...over })], 25, NOW)
                .outcomes;
        expect(post(NOW - DAY)).toEqual(['added']);
        lists.remove(lists.ofUser(alice.id)[0]!.id, alice.id, NOW);

        // the bot sends the same old post with every snapshot
        expect(post(NOW - DAY)).toEqual(['deleted']);
        expect(post(NOW)).toEqual(['deleted']);
        expect(lists.ofUser(alice.id)).toEqual([]);
        // only that list, and only for them
        expect(post(NOW - DAY, { link: manabox })).toEqual(['added']);
        expect(post(NOW - DAY, { telegramId: 600 })).toEqual(['added']);
        lists.remove(lists.ofUser(userOf(600)!.id)[0]!.id, userOf(600)!.id);

        expect(post(NOW + 1)).toEqual(['added']);
        expect(lists.ofUser(alice.id)).toHaveLength(2);
    });

    test('a list deleted again is remembered from the later deletion, however it was added back', () => {
        const alice = users.login(
            { telegramId: 500, username: 'poster', displayName: 'Poster' },
            0
        );
        const byHand = lists.submit(alice.id, goldfish, NOW)!;
        lists.remove(byHand.id, alice.id, NOW);
        const again = lists.submit(alice.id, goldfish, NOW + 1)!;
        lists.remove(again.id, alice.id, NOW + DAY);
        expect(
            lists.importFromChat([entry({ postedAt: NOW + 2 })], 25, NOW + DAY)
                .outcomes
        ).toEqual(['deleted']);
    });

    test('a refused deletion is not remembered, and deleting the account forgets them all', () => {
        const alice = users.login(
            { telegramId: 500, username: 'poster', displayName: 'Poster' },
            0
        );
        const bob = users.login(
            { telegramId: 2, username: 'bob', displayName: 'Bob' },
            0
        );
        const remembered = () => db.query('SELECT * FROM deleted_lists').all();
        const { id } = lists.submit(alice.id, goldfish, 0)!;
        lists.remove(id, bob.id, NOW);
        expect(remembered()).toEqual([]);
        lists.remove(id, alice.id, NOW);
        expect(remembered()).toEqual([
            {
                user_id: alice.id,
                source: 'mtggoldfish',
                ref: '6906342',
                deleted_at: NOW
            }
        ]);
        users.remove(alice.id, NOW);
        expect(remembered()).toEqual([]);
    });

    test(`a list from a chat shows and is read for ${CHAT_LIST_DAYS} days after its latest post, or for good once its poster signs in`, () => {
        lists.importFromChat([entry({ postedAt: NOW })], 25, NOW);
        const user = userOf(500)!;
        const id = lists.ofUser(user.id)[0]!.id;
        approveAndRead(id);

        const offer = lists.offers('Sol Ring', 'Sol Ring', NOW)[0];
        expect(offer).toMatchObject({
            postUrl: 'https://t.me/mtgtradeukraine/10',
            chatTitle: 'Торговий майданчик MTG',
            joined: false
        });

        const expired = NOW + CHAT_LIST_DAYS * DAY + 1;
        expect(lists.offers('Sol Ring', 'Sol Ring', expired)).toEqual([]);
        expect(lists.due(expired)).toEqual([]);
        expect(lists.refreshNow('all', expired)).toEqual([]);
        expect(lists.dueList(id, expired)).toBeNull();

        // signing in makes the user, and the list, theirs
        const joined = users.login(
            { telegramId: 500, username: 'poster', displayName: 'Poster' },
            expired
        );
        expect(joined).toMatchObject({ id: user.id, joinedAt: expired });
        expect(lists.offers('Sol Ring', 'Sol Ring', expired)[0]?.joined).toBe(
            true
        );
        expect(lists.due(expired).map((l) => l.id)).toEqual([id]);
        expect(lists.refreshNow([id], expired)).toEqual([id]);
        expect(lists.dueList(id, expired)?.id).toBe(id);
    });
});
