import { beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '@/server/db/database';
import { ListStore } from '@/server/lists/list-store';
import {
    CHAT_LISTS_CRON,
    CHAT_LISTS_URL,
    ChatListLoader,
    chatListEntry,
    FAILURES_TO_ALERT,
    MAX_CHAT_LISTS
} from '@/server/lists/chat-list-loader';
import { HttpError } from '@/server/outbound/shop-client';
import { captureLogs } from '../capture-logs';
import { fakeApiClient } from '../fake-client';

const logs = captureLogs();

const ENTRY = {
    telegramId: 500,
    username: 'poster_1',
    displayName: ' Poster ',
    link: 'https://www.mtggoldfish.com/deck/6906342#paper',
    postUrl: 'https://t.me/mtgtradeukraine/10',
    chatTitle: 'Торговий майданчик MTG',
    postedAt: 1_765_000_000_000
};

describe('chatListEntry', () => {
    test('a well-formed entry, with its link parsed and its names trimmed', () => {
        expect(chatListEntry(ENTRY)).toEqual({
            ...ENTRY,
            displayName: 'Poster',
            link: { source: 'mtggoldfish', ref: '6906342' }
        });
    });

    test.each<[string, unknown]>([
        ['not an object', 'text'],
        ['null', null],
        [
            'a link that is no list',
            { ...ENTRY, link: 'https://example.com/deck/1' }
        ],
        [
            'a private chat’s post',
            { ...ENTRY, postUrl: 'https://t.me/c/1523138310/10' }
        ],
        [
            'a post on another site',
            { ...ENTRY, postUrl: 'https://example.com/a/10' }
        ],
        ['no username', { ...ENTRY, username: '' }],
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

describe('ChatListLoader', () => {
    let store: ListStore;
    let feed: () => unknown;
    let requests: { url: string; init: RequestInit }[];
    let added: number[];
    let loader: ChatListLoader;

    beforeEach(() => {
        store = new ListStore(openDatabase(':memory:'));
        feed = () => ({ lists: [ENTRY] });
        requests = [];
        added = [];
        const client = fakeApiClient(new URL(CHAT_LISTS_URL).origin, {
            fetchJson: async (url, init) => {
                requests.push({ url, init });
                return feed();
            }
        });
        loader = new ChatListLoader(
            store,
            'the-key',
            (n) => added.push(n),
            client
        );
        logs.length = 0;
    });

    const logged = (message: string) => logs.find((l) => l.message === message);

    test('loads the feed with the key and imports its lists for review', async () => {
        await loader.load();
        expect(requests).toEqual([
            {
                url: CHAT_LISTS_URL,
                init: { headers: { 'X-API-Key': 'the-key' } }
            }
        ]);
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

    test('a list loaded again is reposted, and nobody is told', async () => {
        await loader.load();
        await loader.load();
        expect(added).toEqual([1]);
        expect(
            logs.filter((l) => l.message === 'chat lists loaded').at(-1)
        ).toMatchObject({ reposted: 1, newUsers: 0 });
    });

    test('invalid lists are counted and left out', async () => {
        feed = () => ({ lists: [ENTRY, { ...ENTRY, link: 'nope' }, 'x'] });
        await loader.load();
        expect(logged('chat lists loaded')).toMatchObject({
            lists: 3,
            added: 1,
            invalid: 2
        });
    });

    test(`only the first MAX_CHAT_LISTS lists are read`, async () => {
        feed = () => ({
            lists: Array.from({ length: MAX_CHAT_LISTS + 1 }, (_, i) => ({
                ...ENTRY,
                link: `https://www.mtggoldfish.com/deck/${i + 1}`
            }))
        });
        await loader.load();
        expect(logged('chat lists feed too long')).toMatchObject({
            lists: MAX_CHAT_LISTS + 1,
            kept: MAX_CHAT_LISTS
        });
        expect(logged('chat lists loaded')).toMatchObject({
            lists: MAX_CHAT_LISTS
        });
    });

    test('a feed without lists changes nothing', async () => {
        feed = () => ({ posts: [] });
        await loader.load();
        expect(logged('chat lists feed malformed')).toBeDefined();
        expect(store.withStatus('pending')).toEqual([]);
    });

    test('a refused key is an error; another failure a warning', async () => {
        feed = () => {
            throw new HttpError(404);
        };
        await loader.load();
        expect(logged('chat lists feed refused the key')?.level).toBe('error');

        feed = () => {
            throw new HttpError(502);
        };
        await loader.load();
        expect(logged('chat lists feed failed')?.level).toBe('warn');
        expect(added).toEqual([]);
    });

    test(`FAILURES_TO_ALERT failed loads in a row are an error once, and the next good load says the feed is back`, async () => {
        feed = () => {
            throw new HttpError(503);
        };
        for (let i = 0; i < FAILURES_TO_ALERT + 1; i++) await loader.load();
        expect(logs.map((l) => [l.level, l.message, l.failures])).toEqual([
            ...Array.from({ length: FAILURES_TO_ALERT - 1 }, (_, i) => [
                'warn',
                'chat lists feed failed',
                i + 1
            ]),
            ['error', 'chat lists feed down', FAILURES_TO_ALERT],
            ['warn', 'chat lists feed failed', FAILURES_TO_ALERT + 1]
        ]);

        logs.length = 0;
        feed = () => ({ lists: [ENTRY] });
        await loader.load();
        expect(logs.map((l) => [l.message, l.failures])).toEqual([
            ['chat lists feed back', FAILURES_TO_ALERT + 1],
            ['chat lists loaded', undefined]
        ]);
    });

    test('a malformed feed counts as a failure; a good load before the alert starts the count over', async () => {
        feed = () => ({ posts: [] });
        for (let i = 0; i < FAILURES_TO_ALERT - 1; i++) await loader.load();
        feed = () => ({ lists: [] });
        await loader.load();
        feed = () => ({ posts: [] });
        await loader.load();
        expect(logs.filter((l) => l.level === 'error')).toEqual([]);
        expect(logged('chat lists feed back')).toBeUndefined();
        expect(logs.at(-1)).toMatchObject({
            message: 'chat lists feed malformed',
            failures: 1
        });
    });

    test('a load while one is going joins it', async () => {
        const first = loader.load();
        expect(loader.load()).toBe(first);
        await first;
        expect(requests).toHaveLength(1);
    });

    test('by default it reads the feed through its own client, and runs on Bun.cron', async () => {
        expect(new ChatListLoader(store, 'the-key', () => {})).toBeInstanceOf(
            ChatListLoader
        );
        loader.start(); // Bun.cron
        loader.stop();
        await loader.load();
        expect(requests).toHaveLength(1);
    });

    test('start loads at once and then on its schedule, until stopped', async () => {
        const jobs: { cron: string; tz: string; stopped: boolean }[] = [];
        let tick = () => {};
        const schedule = (
            cron: string,
            handler: () => unknown,
            { tz }: { tz: string }
        ) => {
            const job = { cron, tz, stopped: false };
            jobs.push(job);
            tick = () => void handler();
            return { stop: () => (job.stopped = true) };
        };
        loader.start(schedule);
        loader.start(schedule);
        await loader.load();
        expect(jobs).toEqual([
            { cron: CHAT_LISTS_CRON, tz: 'Europe/Kyiv', stopped: false }
        ]);
        tick();
        await loader.load();
        expect(requests).toHaveLength(2);
        loader.stop();
        expect(jobs[0]!.stopped).toBe(true);
    });
});
