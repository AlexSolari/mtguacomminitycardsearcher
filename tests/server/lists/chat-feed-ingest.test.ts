import { beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '@/server/db/database';
import { ListStore } from '@/server/lists/list-store';
import {
    ChatFeedIngest,
    chatListEntry,
    MAX_CHAT_LISTS,
    MAX_CLOCK_AHEAD_MS
} from '@/server/lists/chat-feed-ingest';
import { captureLogs } from '../capture-logs';

const logs = captureLogs();

const ENTRY = {
    telegramId: 500,
    username: 'poster_1',
    displayName: ' Poster ',
    link: 'https://www.mtggoldfish.com/deck/6906342#paper',
    postUrl: 'https://t.me/mtgtradeukraine/10',
    chatTitle: 'Торговий майданчик MTG',
    postedAt: Date.now() - 3_600_000 // recent, or its list would be too old to add
};

describe('chatListEntry', () => {
    test('a well-formed entry, with its link parsed and its names trimmed', () => {
        expect(chatListEntry(ENTRY)).toEqual({
            ...ENTRY,
            displayName: 'Poster',
            link: { source: 'mtggoldfish', ref: '6906342' }
        });
    });

    test('a poster without a username, and a post in a private chat, are taken (ADR 0024)', () => {
        expect(chatListEntry({ ...ENTRY, username: null })).toMatchObject({
            username: null
        });
        expect(
            chatListEntry({
                ...ENTRY,
                postUrl: 'https://t.me/c/1523138310/10'
            })
        ).toMatchObject({ postUrl: 'https://t.me/c/1523138310/10' });
    });

    test.each<[string, unknown]>([
        ['not an object', 'text'],
        ['null', null],
        [
            'a link that is no list',
            { ...ENTRY, link: 'https://example.com/deck/1' }
        ],
        [
            'a private chat’s link that names no chat by number',
            { ...ENTRY, postUrl: 'https://t.me/c/mtgtrade/10' }
        ],
        [
            'a post on another site',
            { ...ENTRY, postUrl: 'https://example.com/a/10' }
        ],
        ['an empty username', { ...ENTRY, username: '' }],
        ['no username field at all', { ...ENTRY, username: undefined }],
        ['a username with an @', { ...ENTRY, username: '@poster' }],
        ['an id that is not a whole number', { ...ENTRY, telegramId: 1.5 }],
        ['an id as text', { ...ENTRY, telegramId: '500' }],
        ['no date', { ...ENTRY, postedAt: undefined }],
        ['a blank name', { ...ENTRY, displayName: '  ' }],
        ['a name too long', { ...ENTRY, displayName: 'x'.repeat(129) }],
        ['no chat title', { ...ENTRY, chatTitle: undefined }]
    ])('%s is refused', (_, value) => {
        expect(chatListEntry(value)).toBeNull();
    });
});

describe('ChatFeedIngest lists', () => {
    let store: ListStore;
    let added: number[];
    let ingest: ChatFeedIngest;
    let at: number;

    beforeEach(() => {
        store = new ListStore(openDatabase(':memory:'));
        added = [];
        ingest = new ChatFeedIngest(store, (n) => added.push(n));
        at = 1_797_000_000_000;
        logs.length = 0;
    });

    // a snapshot, each one newer than the last
    const snapshot = (lists: unknown) => ({ generatedAt: ++at, lists });
    const logged = (message: string) => logs.find((l) => l.message === message);

    test('imports the snapshot’s lists for review, and tells how many were added', () => {
        expect(ingest.accept(snapshot([ENTRY]))).toEqual({
            result: 'accepted',
            counts: { added: 1 },
            channels: false
        });
        expect(store.withStatus('pending')).toMatchObject([
            {
                source: 'mtggoldfish',
                ref: '6906342',
                postUrl: ENTRY.postUrl,
                joined: false
            }
        ]);
        expect(added).toEqual([1]);
        expect(logged('chat lists loaded')).toMatchObject({
            lists: 1,
            newUsers: 1,
            added: 1
        });
    });

    test('a list pushed again is reposted, and nobody is told', () => {
        ingest.accept(snapshot([ENTRY]));
        ingest.accept(snapshot([ENTRY]));
        expect(added).toEqual([1]);
        expect(
            logs.filter((l) => l.message === 'chat lists loaded').at(-1)
        ).toMatchObject({ reposted: 1, newUsers: 0 });
    });

    test('a list its owner deleted is not added again from the same post, and nobody is told', () => {
        ingest.accept(snapshot([ENTRY]));
        const [list] = store.withStatus('pending');
        store.remove(list!.id, list!.userId);
        expect(ingest.accept(snapshot([ENTRY]))).toMatchObject({
            counts: { deleted: 1 }
        });
        expect(store.withStatus('pending')).toEqual([]);
        expect(added).toEqual([1]);
    });

    test('an expired list posted again is handed over to be read at once', () => {
        const revived: number[][] = [];
        const feed = new ChatFeedIngest(
            {
                importFromChat: () => ({
                    outcomes: ['reposted'],
                    newUsers: 0,
                    revived: [7]
                })
            },
            () => {},
            undefined,
            (ids) => revived.push(ids)
        );
        feed.accept(snapshot([ENTRY]));
        expect(revived).toEqual([[7]]);
    });

    test('invalid lists are counted and left out', () => {
        const done = ingest.accept(
            snapshot([ENTRY, { ...ENTRY, link: 'nope' }, 'x'])
        );
        expect(done).toMatchObject({
            counts: { added: 1, invalid: 2 }
        });
        expect(logged('chat lists loaded')).toMatchObject({ lists: 3 });
    });

    test('only the first MAX_CHAT_LISTS lists are read', () => {
        ingest.accept(
            snapshot(
                Array.from({ length: MAX_CHAT_LISTS + 1 }, (_, i) => ({
                    ...ENTRY,
                    link: `https://www.mtggoldfish.com/deck/${i + 1}`
                }))
            )
        );
        expect(logged('chat feed has too many lists')).toMatchObject({
            lists: MAX_CHAT_LISTS + 1,
            kept: MAX_CHAT_LISTS
        });
        expect(logged('chat lists loaded')).toMatchObject({
            lists: MAX_CHAT_LISTS
        });
    });

    test.each<[string, Record<string, unknown>]>([
        ['no lists', { generatedAt: 1 }],
        ['lists that aren’t a list', { generatedAt: 1, lists: {} }],
        ['no date', { lists: [] }],
        ['a date as text', { generatedAt: 'now', lists: [] }],
        ['a zero date', { generatedAt: 0, lists: [] }]
    ])('%s is invalid, and changes nothing', (_, body) => {
        expect(ingest.accept(body)).toEqual({ result: 'invalid' });
        expect(store.withStatus('pending')).toEqual([]);
    });

    test('a snapshot not newer than the last is stale, and changes nothing', () => {
        const first = snapshot([ENTRY]);
        ingest.accept(first);
        added.length = 0;
        const other = {
            ...ENTRY,
            link: 'https://www.mtggoldfish.com/deck/7'
        };
        expect(
            ingest.accept({ generatedAt: first.generatedAt, lists: [other] })
        ).toEqual({ result: 'stale' });
        expect(
            ingest.accept({
                generatedAt: first.generatedAt - 5,
                lists: [other]
            })
        ).toEqual({ result: 'stale' });
        expect(added).toEqual([]);
        expect(store.withStatus('pending')).toHaveLength(1);
        expect(ingest.accept(snapshot([other])).result).toBe('accepted');
    });

    test('a snapshot dated ahead of our clock is refused, and doesn’t hold up the next one', () => {
        const now = at;
        expect(
            ingest.accept(
                {
                    generatedAt: now + MAX_CLOCK_AHEAD_MS + 1,
                    lists: [ENTRY],
                    force: true
                },
                now
            )
        ).toEqual({ result: 'future' });
        expect(store.withStatus('pending')).toEqual([]);
        expect(logged('chat feed snapshot dated in the future')).toMatchObject({
            level: 'error',
            aheadSeconds: 300
        });
        expect(
            ingest.accept({ generatedAt: now, lists: [ENTRY] }, now).result
        ).toBe('accepted');
    });

    test('a clock a little ahead is fine', () => {
        expect(
            ingest.accept(
                { generatedAt: at + MAX_CLOCK_AHEAD_MS, lists: [ENTRY] },
                at
            ).result
        ).toBe('accepted');
    });

    test('a snapshot whose import failed isn’t counted: its retry is taken', () => {
        let broken = true;
        const flaky = new ChatFeedIngest(
            {
                importFromChat: (...args) => {
                    if (broken) throw new Error('database is locked');
                    return store.importFromChat(...args);
                }
            },
            (n) => added.push(n)
        );
        const body = snapshot([ENTRY]);
        expect(() => flaky.accept(body)).toThrow('database is locked');
        broken = false;
        expect(flaky.accept(body)).toMatchObject({
            result: 'accepted',
            counts: { added: 1 }
        });
        expect(flaky.accept(body)).toEqual({ result: 'stale' });
    });

    test('idle resolves at once when no channels are queued', async () => {
        ingest.accept(snapshot([ENTRY]));
        await ingest.idle();
    });
});
