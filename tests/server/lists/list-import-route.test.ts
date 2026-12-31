import { beforeEach, describe, expect, test } from 'bun:test';
import type { ImportedList } from '@/shared/account';
import {
    LIST_IMPORT_BUCKETS,
    listEntries,
    listImportHandler
} from '@/server/lists/list-import-route';
import { ListRefreshFailure } from '@/server/lists/list-reader';
import type { ListCard, ParsedList } from '@/server/lists/list-card';
import type { ListLink } from '@/server/lists/list-link';
import { RateLimiter } from '@/server/http/rate-limiter';
import { captureLogs } from '../capture-logs';

const logs = captureLogs();

const row = (name: string, quantity = 1, extra: Partial<ListCard> = {}) =>
    ({ name, quantity, finish: 'nonfoil', ...extra }) satisfies ListCard;

// A stand-in for the list reader: answers `list`, or throws `failure`, and records the links it read.
let list: ParsedList;
let failure: Error | null;
let read: ListLink[];
let options: unknown[]; // what each read was asked with
const reader = {
    read: async (link: ListLink, _signal?: AbortSignal, opts?: unknown) => {
        read.push(link);
        options.push(opts);
        if (failure) throw failure;
        return list;
    }
};

let time: number;
let handler: ReturnType<typeof listImportHandler>;
beforeEach(() => {
    list = { cards: [] };
    failure = null;
    read = [];
    options = [];
    time = 0;
    handler = listImportHandler(
        reader,
        new RateLimiter(LIST_IMPORT_BUCKETS, () => time)
    );
});

const post = (body: unknown, contentType = 'application/json') =>
    new Request('http://localhost/api/import-list', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'content-type': contentType }
    });
const importList = (link: unknown, client = '1.2.3.4') =>
    handler(post({ link }), client);
const errorOf = async (res: Response) =>
    [res.status, ((await res.json()) as { error: string }).error] as const;

describe('listImportHandler', () => {
    test('reads the linked list and answers its cards with their counts', async () => {
        list = {
            title: 'Mono Red',
            cards: [
                row('Lightning Bolt', 4),
                row('Mountain', 18),
                row('Bonecrusher Giant // Stomp', 2),
                row('lightning bolt', 2, { set: 'm10', finish: 'foil' })
            ]
        };
        const res = await importList(
            ' https://www.moxfield.com/decks/oEWXWHM5eEGMmopExLWRCA '
        );
        expect(res.status).toBe(200);
        expect((await res.json()) as ImportedList).toEqual({
            title: 'Mono Red',
            cards: [
                { name: 'Lightning Bolt', count: 6 },
                { name: 'Mountain', count: 18 },
                { name: 'Bonecrusher Giant // Stomp', count: 2 }
            ]
        });
        expect(read).toEqual([
            { source: 'moxfield', ref: 'oEWXWHM5eEGMmopExLWRCA' }
        ]);
        expect(logs.at(-1)).toEqual(
            expect.objectContaining({
                message: 'search list imported',
                source: 'moxfield',
                cards: 3
            })
        );
        // the client's address isn't logged
        expect(JSON.stringify(logs)).not.toContain('1.2.3.4');
    });

    test('is read as an import, from the imports’ share of the quota', async () => {
        await importList('https://www.mtggoldfish.com/deck/1');
        expect(options).toEqual([{ forImport: true }]);
    });

    test('a list without a title answers null', async () => {
        list = { cards: [row('Opt')] };
        const res = await importList('https://www.mtggoldfish.com/deck/1');
        expect(((await res.json()) as ImportedList).title).toBeNull();
    });

    test('refuses what isn’t a list link without reading anything or spending a token', async () => {
        for (const link of ['https://example.com/deck/1', '', 42, null])
            expect(await errorOf(await importList(link))).toEqual([
                400,
                'invalid-link'
            ]);
        expect(
            await errorOf(
                await handler(
                    post(
                        { link: 'https://www.mtggoldfish.com/deck/1' },
                        'text/plain'
                    ),
                    '1.2.3.4'
                )
            )
        ).toEqual([400, 'invalid-link']);
        expect(read).toEqual([]);
        // every token is still there
        for (let i = 0; i < LIST_IMPORT_BUCKETS[0]!.capacity; i++)
            expect(
                (await importList('https://www.mtggoldfish.com/deck/1')).status
            ).toBe(200);
    });

    test('a client past LIST_IMPORT_BUCKETS gets a 429 with Retry-After; others don’t', async () => {
        const link = 'https://www.mtggoldfish.com/deck/1';
        const { capacity, refillMs } = LIST_IMPORT_BUCKETS[0]!;
        for (let i = 0; i < capacity; i++)
            expect((await importList(link)).status).toBe(200);
        const res = await importList(link);
        expect(await errorOf(res)).toEqual([429, 'too-many']);
        expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
        expect(read).toHaveLength(capacity);
        expect((await importList(link, '5.6.7.8')).status).toBe(200);
        time += refillMs / capacity;
        expect((await importList(link)).status).toBe(200);
    });

    test('says why a list couldn’t be read', async () => {
        const failing = async (err: Error) => {
            failure = err;
            time += 3_600_000; // a fresh bucket each time
            return errorOf(
                await importList('https://www.mtggoldfish.com/deck/2')
            );
        };
        expect(await failing(new ListRefreshFailure('not-found'))).toEqual([
            404,
            'not-found'
        ]);
        expect(await failing(new ListRefreshFailure('unreadable'))).toEqual([
            422,
            'unreadable'
        ]);
        expect(await failing(new ListRefreshFailure('too-large'))).toEqual([
            422,
            'too-large'
        ]);
        expect(await failing(new Error('boom'))).toEqual([502, 'unavailable']);
        expect(logs.at(-1)).toEqual(
            expect.objectContaining({
                message: 'search list import failed',
                source: 'mtggoldfish',
                reason: 'unavailable'
            })
        );
    });
});

describe('listEntries', () => {
    test('caps a card’s copies, and skips rows with no name to search', () => {
        expect(
            listEntries([
                row('Sol Ring', 9_000),
                row('sol ring', 9_000),
                row('???')
            ])
        ).toEqual([{ name: 'Sol Ring', count: 10_000 }]);
    });
});
