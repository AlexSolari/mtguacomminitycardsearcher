import { beforeEach, describe, expect, test } from 'bun:test';
import {
    MAX_WATCHES_PER_USER,
    TEST_MESSAGE_EVERY_MS,
    WATCH_DAYS,
    IMPORT_EVERY_MS,
    type ImportedCards,
    type ModeratedWatches,
    type MyWatches,
    type Watch
} from '@/shared/watches';
import { MAX_SEARCH_RESULTS } from '@/shared/account';
import { CHECK_CAPACITY } from '@/server/watches/watch-checker';
import { UserStore, type User } from '@/server/auth/user-store';
import type { SessionAuth } from '@/server/auth/signed-in';
import type { NameResolver } from '@/server/scryfall/name-resolver';
import { WatchStore } from '@/server/watches/watch-store';
import {
    myWatch,
    WATCH_BUCKETS,
    watchesHandlers
} from '@/server/watches/watches-route';
import type { Bucket } from '@/server/http/rate-limiter';
import { HttpError } from '@/server/outbound/shop-client';
import { ListRefreshFailure } from '@/server/lists/list-reader';
import type { ListLink } from '@/server/lists/list-link';
import type { ParsedList } from '@/server/lists/list-card';
import { captureLogs } from '../capture-logs';
import { request, seedUsers, xUserAuth } from '../route-requests';
import { openTestDatabase } from '../test-database';

const logs = captureLogs();
const DAY = 24 * 60 * 60_000;

// Knows a few cards the way Scryfall names them; anything else it can't place. While `scryfallDown`, it places nothing,
// as when Scryfall is paused or failing. `resolved` records what it was asked.
const CARDS: Record<string, { name: string; fullName: string }> = {
    'sol ring': { name: 'Sol Ring', fullName: 'Sol Ring' },
    'bonecrusher giant': {
        name: 'Bonecrusher Giant',
        fullName: 'Bonecrusher Giant // Stomp'
    },
    // the resolver keeps the typed spelling when it's the card's name already
    'lim-dul s vault!!': {
        name: 'LIM-DUL S VAULT!!',
        fullName: "Lim-Dûl's Vault"
    }
};
let scryfallDown: boolean;
let resolved: string[];
const names: NameResolver = {
    resolve: async (card) => {
        resolved.push(card);
        if (scryfallDown)
            return { name: card, fullName: card, unavailable: true };
        const found = CARDS[card.toLowerCase()];
        return found
            ? { ...found, foundBy: 'index' }
            : { name: card, fullName: card };
    }
};

// A stand-in for the bot: records the test messages, or fails them with `refuse`.
let tests: number[];
let refuse: Error | null;
const bot = {
    botUsername: async () => 'cards_bot',
    sendTest: async (chatId: number) => {
        if (refuse) throw refuse;
        tests.push(chatId);
    }
};

// A stand-in for the list reader: answers `list`, or throws `listFailure`, and records the links it read.
let list: ParsedList;
let listFailure: Error | null;
let read: ListLink[];
const reader = {
    read: async (link: ListLink, _signal?: AbortSignal, options?: unknown) => {
        // from the imports' share of the quota
        expect(options).toEqual({ forImport: true });
        read.push(link);
        if (listFailure) throw listFailure;
        return list;
    }
};
const row = (name: string) => ({
    name,
    quantity: 1,
    finish: 'nonfoil' as const
});

describe('watches routes', () => {
    let users: UserStore;
    let watches: WatchStore;
    let alice: User;
    let bob: User;
    let mod: User;
    let routes: ReturnType<typeof watchesHandlers>;
    let time: number;

    beforeEach(() => {
        const db = openTestDatabase();
        users = new UserStore(db);
        watches = new WatchStore(db);
        ({ alice, bob, mod } = seedUsers(users));
        const auth = xUserAuth(users, (user) => user.id === mod.id);
        time = 1000;
        scryfallDown = false;
        resolved = [];
        tests = [];
        refuse = null;
        list = { cards: [] };
        listFailure = null;
        read = [];
        routes = watchesHandlers(watches, auth, names, bot, () => time, reader);
    });

    const save = (user: User | null, body: unknown, type?: string) =>
        routes.save(request('/api/watches', user, { body, type }));
    const mine = async (user: User) =>
        (await (
            await routes.mine(request('/api/watches', user))
        ).json()) as MyWatches;

    test('a user watches a card by any name a search takes; it is stored by Scryfall’s', async () => {
        const res = await save(alice, { card: ' bonecrusher giant ' });
        expect(res.status).toBe(201);
        const watch = (await res.json()) as Watch;
        expect(watch).toEqual({
            id: expect.any(Number),
            card: 'Bonecrusher Giant',
            maxPrice: null,
            createdAt: 1000,
            expiresAt: 1000 + WATCH_DAYS * DAY,
            checkedAt: null,
            notifiedAt: null,
            found: 0,
            fromPrice: null
        });
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            nameKey: 'bonecrusher giant',
            fullName: 'Bonecrusher Giant // Stomp'
        });
        expect(await mine(alice)).toEqual({
            watches: [watch],
            max: MAX_WATCHES_PER_USER,
            bot: 'cards_bot'
        });
        expect((await mine(bob)).watches).toEqual([]);
        expect(logs.map((l) => [l.message, l.user, l.card])).toEqual([
            ['watch added', alice.id, 'Bonecrusher Giant']
        ]);
    });

    test('a card typed right but for its case, accents or punctuation is stored as Scryfall writes it', async () => {
        const res = await save(alice, { card: 'LIM-DUL S VAULT!!' });
        expect(await res.json()).toMatchObject({ card: "Lim-Dûl's Vault" });
        expect(watches.ofUser(alice.id)).toMatchObject([
            { card: "Lim-Dûl's Vault", nameKey: 'lim dul s vault' }
        ]);
    });

    test('watching a card again sets its price and renews it', async () => {
        const first = (await (
            await save(alice, { card: 'Sol Ring' })
        ).json()) as Watch;
        time = 5000;
        const res = await save(alice, { card: 'sol ring', maxPrice: 120 });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            ...first,
            maxPrice: 120,
            expiresAt: 5000 + WATCH_DAYS * DAY
        });
        expect((await mine(alice)).watches).toHaveLength(1);
        expect(logs.at(-1)?.message).toBe('watch renewed');
    });

    test('says what the last check found within today’s price limit, and the cheapest', async () => {
        const watch = (await (
            await save(alice, { card: 'Sol Ring' })
        ).json()) as Watch;
        // two sellers' copies of `b` differ only in price; nothing was announced, as when the bot can't write
        watches.checked(
            watch.id,
            { seen: {}, stock: { a: [300], b: [250, 120], trader: [null] } },
            2000,
            false
        );
        expect((await mine(alice)).watches[0]).toMatchObject({
            found: 4,
            fromPrice: 120
        });
        // a lower limit leaves out dearer offers, and traders', at once
        await save(alice, { card: 'Sol Ring', maxPrice: 200 });
        expect((await mine(alice)).watches[0]).toMatchObject({
            found: 1,
            fromPrice: 120
        });
        // only traders' offers: found, with no price
        const [stored] = watches.ofUser(alice.id);
        expect(
            myWatch({ ...stored!, maxPrice: null, stock: { trader: [null] } })
        ).toMatchObject({ found: 1, fromPrice: null });
    });

    describe('for moderators', () => {
        const everyone = async (q = '', user = mod) =>
            routes.everyone(
                request(
                    `/api/admin/watches?${new URLSearchParams({ q })}`,
                    user
                )
            );
        const watchers = async (q = '') =>
            ((await (await everyone(q)).json()) as ModeratedWatches).watchers;

        test('lists who watches what, newest first, and how many cards the checker has', async () => {
            await save(alice, { card: 'Sol Ring' });
            time = 2000;
            await save(bob, { card: 'Sol Ring', maxPrice: 50 });
            time = 3000;
            const giant = (await (
                await save(alice, { card: 'Bonecrusher Giant' })
            ).json()) as Watch;
            users.setBanned(bob.id, true);
            const res = await everyone();
            expect(res.status).toBe(200);
            const body = (await res.json()) as ModeratedWatches;
            expect(body).toMatchObject({
                users: 2,
                cards: 2,
                capacity: CHECK_CAPACITY
            });
            expect(
                body.watchers.map((w) => [
                    w.username,
                    w.displayName,
                    w.banned,
                    w.watches.map((x) => x.card)
                ])
            ).toEqual([
                ['alice', 'ALICE', false, ['Bonecrusher Giant', 'Sol Ring']],
                ['bob', 'BOB', true, ['Sol Ring']]
            ]);
            expect(body.watchers[0]!.watches[0]).toEqual(giant);
            // an expired watch is listed, but isn't a card the checker searches
            time = 3000 + WATCH_DAYS * DAY;
            expect(
                ((await (await everyone()).json()) as ModeratedWatches).cards
            ).toBe(0);
        });

        test('a search finds users with all their watches, or the watches on a card', async () => {
            await save(alice, { card: 'Sol Ring' });
            await save(alice, { card: 'Bonecrusher Giant' });
            await save(bob, { card: 'Bonecrusher Giant' });
            const found = async (q: string) =>
                (await watchers(q)).map((w) => [
                    w.username,
                    w.watches.map((x) => x.card)
                ]);
            expect(await found('@ali')).toEqual([
                ['alice', ['Bonecrusher Giant', 'Sol Ring']]
            ]);
            expect(await found('ALICE')).toEqual([
                ['alice', ['Bonecrusher Giant', 'Sol Ring']]
            ]);
            // bob's watch is the newest
            expect(await found('bonecrusher')).toEqual([
                ['bob', ['Bonecrusher Giant']],
                ['alice', ['Bonecrusher Giant']]
            ]);
            // "@" names a user only
            expect(await found('@sol')).toEqual([]);
        });

        test('says which watchers are moderators, who can’t be banned', async () => {
            await save(alice, { card: 'Sol Ring' });
            await save(mod, { card: 'Sol Ring' });
            expect(
                (await watchers()).map((w) => [w.username, w.admin])
            ).toEqual([
                ['mod', true],
                ['alice', false]
            ]);
        });

        test('a moderator removes any user’s watch, and only a moderator can', async () => {
            const watch = (await (
                await save(alice, { card: 'Sol Ring' })
            ).json()) as Watch;
            const remove = (id: string, user: User = mod) =>
                routes.removeAny(
                    request(`/api/admin/watches/${id}`, user, {
                        method: 'DELETE'
                    }),
                    id
                );
            expect((await remove(String(watch.id), alice)).status).toBe(403);
            logs.length = 0;
            expect((await remove(String(watch.id))).status).toBe(204);
            expect(watches.ofUser(alice.id)).toEqual([]);
            expect(logs).toMatchObject([
                {
                    message: 'watch deleted by moderator',
                    user: alice.id,
                    watch: watch.id,
                    moderator: mod.id
                }
            ]);
            expect((await remove(String(watch.id))).status).toBe(404);
            expect((await remove('x')).status).toBe(404);
        });

        test(`shows at most ${MAX_SEARCH_RESULTS} users, and only to moderators`, async () => {
            for (let i = 0; i < MAX_SEARCH_RESULTS + 1; i++) {
                const user = users.login(
                    {
                        telegramId: 100 + i,
                        username: `u${i}`,
                        displayName: `U${i}`
                    },
                    0
                );
                await save(user, { card: 'Sol Ring' });
            }
            const body = (await (await everyone()).json()) as ModeratedWatches;
            expect(body.watchers).toHaveLength(MAX_SEARCH_RESULTS);
            expect(body.users).toBe(MAX_SEARCH_RESULTS + 1);
            expect((await everyone('', alice)).status).toBe(403);
        });
    });

    test('refuses what isn’t a card, a card nobody knows, and a bad price', async () => {
        const refused = async (body: unknown, type?: string) => {
            const res = await save(alice, body, type);
            return [
                res.status,
                ((await res.json()) as { error: string }).error
            ];
        };
        expect(await refused({ card: '' })).toEqual([400, 'invalid-card']);
        expect(await refused({ card: 42 })).toEqual([400, 'invalid-card']);
        expect(await refused({ card: 'x'.repeat(500) })).toEqual([
            400,
            'invalid-card'
        ]);
        expect(await refused('card=Sol Ring', 'text/plain')).toEqual([
            400,
            'invalid-card'
        ]);
        expect(await refused({ card: 'Sol Rnig' })).toEqual([
            400,
            'unknown-card'
        ]);
        for (const maxPrice of [0, -5, 1.5, '100', 2_000_000])
            expect(await refused({ card: 'Sol Ring', maxPrice })).toEqual([
                400,
                'invalid-price'
            ]);
        expect(watches.count(alice.id)).toBe(0);
    });

    test('while Scryfall can’t be asked, a new card is refused as unavailable, not unknown', async () => {
        scryfallDown = true;
        const res = await save(alice, { card: 'Sol Ring' });
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: 'lookup-unavailable' });
        expect(watches.count(alice.id)).toBe(0);
    });

    test('a card already watched is updated without asking Scryfall again', async () => {
        await save(alice, { card: 'Bonecrusher Giant' });
        resolved = [];
        scryfallDown = true;
        const res = await save(alice, {
            card: 'bonecrusher giant',
            maxPrice: 50
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            card: 'Bonecrusher Giant',
            maxPrice: 50
        });
        expect(resolved).toEqual([]);
        expect(watches.ofUser(alice.id)).toMatchObject([
            {
                card: 'Bonecrusher Giant',
                fullName: 'Bonecrusher Giant // Stomp'
            }
        ]);
    });

    test(`a user may watch at most ${MAX_WATCHES_PER_USER} cards, but may still renew those`, async () => {
        for (let i = 0; i < MAX_WATCHES_PER_USER; i++)
            watches.save(
                alice.id,
                {
                    name: `Card ${i}`,
                    nameKey: `card ${i}`,
                    fullName: `Card ${i}`,
                    maxPrice: null
                },
                0,
                1
            );
        const res = await save(alice, { card: 'Sol Ring' });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'too-many' });
        // refused before its name is looked up
        expect(resolved).toEqual([]);
        watches.remove(watches.ofUser(alice.id)[0]!.id, alice.id);
        // two at once, with room for one
        const both = await Promise.all([
            save(alice, { card: 'Sol Ring' }),
            save(alice, { card: 'Bonecrusher Giant' })
        ]);
        expect(both.map((r) => r.status)).toEqual([201, 400]);
        expect(watches.count(alice.id)).toBe(MAX_WATCHES_PER_USER);
        expect((await save(alice, { card: 'Sol Ring' })).status).toBe(200);
    });

    test('a user looks up only so many new names in a while; the cards they watch need none', async () => {
        const [{ capacity }] = WATCH_BUCKETS as [Bucket];
        await save(alice, { card: 'Sol Ring' });
        for (let i = 1; i < capacity; i++)
            expect((await save(alice, { card: `Made up ${i}` })).status).toBe(
                400
            );
        expect(resolved).toHaveLength(capacity);

        const res = await save(alice, { card: 'Bonecrusher Giant' });
        expect(res.status).toBe(429);
        expect(res.headers.get('Retry-After')).toBe('1');
        expect(await res.json()).toEqual({ error: 'too-soon' });
        expect(resolved).toHaveLength(capacity);

        // a price change asks nobody, and others have their own limit
        expect(
            (await save(alice, { card: 'Sol Ring', maxPrice: 50 })).status
        ).toBe(200);
        expect((await save(bob, { card: 'Sol Ring' })).status).toBe(201);
        time += 1000;
        expect((await save(alice, { card: 'Bonecrusher Giant' })).status).toBe(
            201
        );
    });

    test('a whole list of cards fits in the limit twice over', () => {
        for (const { capacity } of WATCH_BUCKETS)
            expect(capacity).toBeGreaterThanOrEqual(2 * MAX_WATCHES_PER_USER);
    });

    test('a user deletes only their own watches', async () => {
        const { id } = (await (
            await save(alice, { card: 'Sol Ring' })
        ).json()) as Watch;
        const remove = (user: User, watchId: string) =>
            routes.remove(
                request(`/api/watches/${watchId}`, user, { method: 'DELETE' }),
                watchId
            );
        expect((await remove(bob, String(id))).status).toBe(404);
        expect((await remove(alice, 'abc')).status).toBe(404);
        expect((await remove(alice, String(id))).status).toBe(204);
        expect((await mine(alice)).watches).toEqual([]);
        expect(logs.at(-1)).toMatchObject({
            message: 'watch deleted',
            user: alice.id,
            watch: id
        });
    });

    test('by default a watch is dated by the real clock', async () => {
        const auth: SessionAuth = {
            currentUser: () => alice,
            isAdmin: () => false
        };
        const before = Date.now();
        const res = await watchesHandlers(watches, auth, names, null).save(
            request('/api/watches', alice, { body: { card: 'Sol Ring' } })
        );
        expect(((await res.json()) as Watch).createdAt).toBeGreaterThanOrEqual(
            before
        );
    });

    describe('import', () => {
        const importList = (link: unknown, user: User | null = alice) =>
            routes.importList(
                request('/api/watches/import', user, { body: { link } })
            );

        test('reads a list from a link /lists takes and answers its cards, each once, without basic lands', async () => {
            list = {
                title: 'Mono Red',
                cards: [
                    row('Lightning Bolt'),
                    row('Mountain'),
                    row('Snow-Covered Mountain'),
                    row('Bonecrusher Giant // Stomp'),
                    row('lightning bolt'),
                    row('Wastes')
                ]
            };
            const res = await importList(
                ' https://www.mtggoldfish.com/deck/6906342#paper '
            );
            expect(res.status).toBe(200);
            expect((await res.json()) as ImportedCards).toEqual({
                title: 'Mono Red',
                cards: ['Lightning Bolt', 'Bonecrusher Giant // Stomp']
            });
            expect(read).toEqual([{ source: 'mtggoldfish', ref: '6906342' }]);
            // nothing is watched until the user picks
            expect(watches.count(alice.id)).toBe(0);
            expect(logs.at(-1)).toMatchObject({
                message: 'watch list imported',
                user: alice.id,
                source: 'mtggoldfish',
                cards: 2
            });
        });

        test('one import per user every IMPORT_EVERY_MS', async () => {
            const link = 'https://www.mtggoldfish.com/deck/1';
            expect((await importList(link)).status).toBe(200);
            const res = await importList(link);
            expect(res.status).toBe(429);
            expect(await res.json()).toEqual({ error: 'too-soon' });
            expect((await importList(link, bob)).status).toBe(200);
            time += IMPORT_EVERY_MS;
            expect((await importList(link)).status).toBe(200);
        });

        test('refuses what isn’t a list link, and says why a list couldn’t be read', async () => {
            for (const link of ['https://example.com/deck/1', '', 42])
                expect(await (await importList(link)).json()).toEqual({
                    error: 'invalid-link'
                });
            const failing = async (err: Error) => {
                listFailure = err;
                time += IMPORT_EVERY_MS;
                const res = await importList(
                    'https://www.mtggoldfish.com/deck/2'
                );
                return [
                    res.status,
                    ((await res.json()) as { error: string }).error
                ];
            };
            expect(await failing(new ListRefreshFailure('not-found'))).toEqual([
                404,
                'not-found'
            ]);
            expect(await failing(new ListRefreshFailure('too-large'))).toEqual([
                422,
                'too-large'
            ]);
            expect(await failing(new Error('boom'))).toEqual([
                502,
                'unavailable'
            ]);
            expect(logs.at(-1)).toMatchObject({
                message: 'watch list import failed',
                reason: 'unavailable'
            });
        });

        test('without a reader, or a session, there’s no import', async () => {
            const off = watchesHandlers(
                watches,
                xUserAuth(users, () => false),
                names,
                null
            );
            const res = await off.importList(
                request('/api/watches/import', alice, {
                    body: { link: 'https://www.mtggoldfish.com/deck/1' }
                })
            );
            expect(res.status).toBe(400);
            expect(
                (await importList('https://www.mtggoldfish.com/deck/1', null))
                    .status
            ).toBe(401);
        });
    });

    describe('test message', () => {
        const sendTest = async (user: User | null) => {
            const res = await routes.test(
                request('/api/watches/test', user, { body: {} })
            );
            return [
                res.status,
                res.status === 204
                    ? null
                    : ((await res.json()) as { error: string }).error
            ];
        };

        test('the bot writes to the user, once per TEST_MESSAGE_EVERY_MS', async () => {
            expect(await sendTest(alice)).toEqual([204, null]);
            expect(tests).toEqual([alice.telegramId]);
            expect(await sendTest(alice)).toEqual([429, 'too-soon']);
            expect(await sendTest(bob)).toEqual([204, null]);
            time += TEST_MESSAGE_EVERY_MS;
            expect(await sendTest(alice)).toEqual([204, null]);
            expect(tests).toEqual([
                alice.telegramId,
                bob.telegramId,
                alice.telegramId
            ]);
            expect(logs.at(-1)).toMatchObject({
                message: 'test message sent',
                user: alice.id
            });
        });

        test('says when Telegram refuses (no Start pressed) and when it is down', async () => {
            refuse = new HttpError(403);
            expect(await sendTest(alice)).toEqual([409, 'not-started']);
            refuse = new HttpError(400);
            expect(await sendTest(bob)).toEqual([409, 'not-started']);
            time += TEST_MESSAGE_EVERY_MS;
            refuse = new HttpError(502);
            expect(await sendTest(alice)).toEqual([502, 'unavailable']);
            time += TEST_MESSAGE_EVERY_MS;
            refuse = new Error('timeout');
            expect(await sendTest(alice)).toEqual([502, 'unavailable']);
            expect(logs.at(-1)).toMatchObject({
                message: 'test message failed',
                user: alice.id,
                status: undefined
            });
        });

        test('without a bot, notifications are off', async () => {
            const auth: SessionAuth = {
                currentUser: () => alice,
                isAdmin: () => false
            };
            const off = watchesHandlers(watches, auth, names, null);
            const res = await off.test(
                request('/api/watches/test', alice, { body: {} })
            );
            expect(res.status).toBe(503);
            expect(await res.json()).toEqual({ error: 'notifications-off' });
            expect(
                (await (await off.mine(request('/api/watches', alice))).json())
                    .bot
            ).toBeNull();
        });

        test('needs a session', async () => {
            expect((await sendTest(null))[0]).toBe(401);
        });
    });

    test('everything needs a session', async () => {
        expect((await routes.mine(request('/api/watches', null))).status).toBe(
            401
        );
        expect((await save(null, { card: 'Sol Ring' })).status).toBe(401);
    });
});
