import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    HttpError,
    InvalidJsonError,
    ShopClient
} from '@/server/outbound/shop-client';
import {
    inventoryPath,
    MwsinglesInventory,
    POLL_MS,
    TICK
} from '@/server/shops/mwsingles/mwsingles-inventory';
import type { MwsinglesOffer } from '@/server/shops/mwsingles/mwsingles-parser';
import { fakeApiClient } from '../../fake-client';
import { captureLogs } from '../../capture-logs';

const logs = captureLogs();
const MIN = 60_000;
const T0 = Date.parse('2026-12-01T12:00:00Z');
const PATH = '/api/partner/v1/inventory';

const offer = (name: string, extra: Partial<MwsinglesOffer> = {}) =>
    ({
        stock_id: name,
        card_id: 'c1',
        printing_id: 'p1',
        game: 'mtg',
        name,
        is_token: false,
        finish: 'nonfoil',
        available_quantity: 1,
        price_minor: 2000,
        currency: 'UAH',
        ...extra
    }) satisfies MwsinglesOffer;

const snapshot = (offers: MwsinglesOffer[]) => ({
    schema_version: 1,
    offer_count: offers.length,
    offers
});

type Answer = { json: unknown; headers?: Record<string, string> } | Error;

// A client answering each inventory request with the next of `answers`; `requests` records the headers sent.
function fakeShop(...answers: Answer[]) {
    const requests: Record<string, string>[] = [];
    const client = fakeApiClient('https://mwsingles.com', {
        fetchJsonWithHeaders: async (url: string, init: RequestInit) => {
            expect(url).toBe(`https://mwsingles.com${PATH}`);
            requests.push(init.headers as Record<string, string>);
            const answer = answers.shift();
            if (!answer) throw new Error('unexpected request');
            if (answer instanceof Error) throw answer;
            return { json: answer.json, headers: new Headers(answer.headers) };
        }
    });
    return { client, requests };
}

const httpError = (status: number, headers: Record<string, string> = {}) =>
    new HttpError(status, { headers: new Headers(headers) });

// An inventory on a fake clock (`clock.t`), without a file and without jitter.
function inventory(client: ShopClient, key: string | undefined = 'key') {
    const clock = { t: T0 };
    const inv = new MwsinglesInventory(
        null,
        key,
        client,
        () => clock.t,
        () => 0
    );
    return { inv, clock };
}

const names = (offers: MwsinglesOffer[]) => offers.map((o) => o.name);

describe('MwsinglesInventory', () => {
    test('downloads the snapshot with the key and finds cards by name or either face', async () => {
        const { client, requests } = fakeShop({
            json: snapshot([
                offer('Æther Vial'),
                offer('Fire // Ice'),
                offer('Treasure', { is_token: true }),
                offer('Opt'),
                offer('Opt', { stock_id: 'second' })
            ]),
            headers: { ETag: 'W/"a"' }
        });
        const { inv } = inventory(client);
        await inv.sync();
        expect(requests).toEqual([{ 'X-API-Key': 'key' }]);
        expect(names(inv.find('aether vial'))).toEqual(['Æther Vial']);
        expect(names(inv.find('Fire', 'Fire // Ice'))).toEqual(['Fire // Ice']);
        expect(names(inv.find('Ice'))).toEqual(['Fire // Ice']);
        // offers with the same name stay apart
        expect(inv.find('Opt').map((o) => o.stock_id)).toEqual([
            'Opt',
            'second'
        ]);
        expect(inv.find('Treasure')).toEqual([]);
        expect(inv.find('Black Lotus')).toEqual([]);
        expect(logs).toMatchObject([
            { message: 'shop inventory updated', shop: 'mwsingles', offers: 5 }
        ]);
    });

    test("fails searches until there's an inventory, or without a key", async () => {
        const { client, requests } = fakeShop(httpError(503));
        const { inv } = inventory(client);
        expect(() => inv.find('Opt')).toThrow('inventory not loaded');
        await inv.sync();
        expect(() => inv.find('Opt')).toThrow('inventory not loaded');

        const none = inventory(fakeShop().client, '');
        await none.inv.sync();
        expect(() => none.inv.find('Opt')).toThrow('MWSHOP_API_KEY is not set');
        expect(requests).toHaveLength(1);
    });

    test('asks again only when due, with the saved ETag; a 304 keeps the inventory', async () => {
        const next = new Date(T0 + 70 * MIN).toISOString();
        const { client, requests } = fakeShop(
            {
                json: snapshot([offer('Opt')]),
                headers: { ETag: 'W/"v1"', 'X-Next-Refresh-At': next }
            },
            httpError(304, {
                'X-Next-Refresh-At': new Date(T0 + 130 * MIN).toISOString()
            })
        );
        const { inv, clock } = inventory(client);
        await inv.sync();
        clock.t = T0 + 69 * MIN;
        await inv.sync();
        expect(requests).toHaveLength(1);
        clock.t = T0 + 70 * MIN;
        await inv.sync();
        expect(requests[1]).toEqual({
            'X-API-Key': 'key',
            'If-None-Match': 'W/"v1"'
        });
        expect(names(inv.find('Opt'))).toEqual(['Opt']);
        // the 304's own X-Next-Refresh-At sets the next time
        clock.t = T0 + 129 * MIN;
        await inv.sync();
        expect(requests).toHaveLength(2);
    });

    test('tells its listeners of each new snapshot, but not of a 304 or a failure', async () => {
        const { client } = fakeShop(
            { json: snapshot([offer('Opt')]) },
            httpError(304),
            httpError(503),
            { json: snapshot([offer('Opt'), offer('Ponder')]) }
        );
        const { inv, clock } = inventory(client);
        let updates = 0;
        inv.onUpdate(() => updates++);
        for (let i = 0; i < 4; i++) {
            await inv.sync();
            clock.t += 3 * 60 * MIN;
        }
        expect(updates).toBe(2);
    });

    test('waits an hour without X-Next-Refresh-At, and between 30 minutes and 2 hours with an odd one', async () => {
        for (const [header, due] of [
            [undefined, 60],
            [new Date(T0).toISOString(), 30],
            [new Date(T0 + 600 * MIN).toISOString(), 120],
            ['soon', 60]
        ] as const) {
            const { client, requests } = fakeShop(
                {
                    json: snapshot([]),
                    headers: header ? { 'X-Next-Refresh-At': header } : {}
                },
                { json: snapshot([]) }
            );
            const { inv, clock } = inventory(client);
            await inv.sync();
            clock.t = T0 + (due - 1) * MIN;
            await inv.sync();
            clock.t = T0 + due * MIN;
            await inv.sync();
            expect(requests).toHaveLength(2);
        }
    });

    test('adds a random offset of up to 5 minutes', async () => {
        const { client, requests } = fakeShop(
            { json: snapshot([]) },
            { json: snapshot([]) }
        );
        const clock = { t: T0 };
        const inv = new MwsinglesInventory(
            null,
            'key',
            client,
            () => clock.t,
            () => 0.5
        );
        await inv.sync();
        clock.t = T0 + 62 * MIN;
        await inv.sync();
        expect(requests).toHaveLength(1);
        clock.t = T0 + 62.5 * MIN;
        await inv.sync();
        expect(requests).toHaveLength(2);
    });

    test('a new snapshot replaces the old one; an empty one is an empty shop', async () => {
        const { client } = fakeShop(
            { json: snapshot([offer('Opt'), offer('Daze')]) },
            { json: snapshot([offer('Daze')]) },
            { json: snapshot([]) }
        );
        const { inv, clock } = inventory(client);
        await inv.sync();
        clock.t += POLL_MS;
        await inv.sync();
        expect(inv.find('Opt')).toEqual([]);
        expect(names(inv.find('Daze'))).toEqual(['Daze']);
        clock.t += 2 * POLL_MS;
        await inv.sync();
        expect(inv.find('Daze')).toEqual([]);
    });

    test.each([
        ['a 503', httpError(503)],
        [
            'a gateway page',
            new InvalidJsonError('expected JSON, got text/html')
        ],
        ['a dropped connection', new Error('socket closed')],
        ['another schema', { json: { schema_version: 2, offers: [] } }],
        [
            'a snapshot cut short',
            { json: { schema_version: 1, offer_count: 2, offers: [] } }
        ]
    ] as const)('%s keeps the inventory', async (_, failure) => {
        const { client } = fakeShop(
            { json: snapshot([offer('Opt')]), headers: { ETag: 'W/"v1"' } },
            failure
        );
        const { inv, clock } = inventory(client);
        await inv.sync();
        clock.t += POLL_MS;
        logs.length = 0;
        await inv.sync();
        expect(names(inv.find('Opt'))).toEqual(['Opt']);
        expect(logs).toMatchObject([
            {
                level: 'warn',
                message: 'shop inventory sync failed, keeping it',
                shop: 'mwsingles',
                offers: 1,
                retry_in_s: 300
            }
        ]);
    });

    test('retries after 5, 10, 20, 40 minutes, then hourly', async () => {
        const { client, requests } = fakeShop(
            ...Array.from({ length: 7 }, () => httpError(502))
        );
        const { inv, clock } = inventory(client);
        const gaps: number[] = [];
        let last = clock.t;
        for (let minute = 0; minute <= 300; minute++) {
            clock.t = T0 + minute * MIN;
            const before = requests.length;
            await inv.sync();
            if (requests.length > before && minute > 0) {
                gaps.push((clock.t - last) / MIN);
                last = clock.t;
            }
        }
        expect(gaps).toEqual([5, 10, 20, 40, 60, 60, 60]);
    });

    test('honours a longer Retry-After on a 429 or 503', async () => {
        for (const status of [429, 503]) {
            const { client, requests } = fakeShop(
                httpError(status, { 'Retry-After': '900' }),
                { json: snapshot([]) }
            );
            const { inv, clock } = inventory(client);
            await inv.sync();
            clock.t = T0 + 14 * MIN;
            await inv.sync();
            expect(requests).toHaveLength(1);
            clock.t = T0 + 15 * MIN;
            await inv.sync();
            expect(requests).toHaveLength(2);
        }
    });

    test('a refused key is an error, asked again in an hour', async () => {
        const { client, requests } = fakeShop(
            { json: snapshot([offer('Opt')]) },
            httpError(401),
            httpError(401)
        );
        const { inv, clock } = inventory(client);
        await inv.sync();
        clock.t += POLL_MS;
        logs.length = 0;
        await inv.sync();
        expect(logs).toMatchObject([
            {
                level: 'error',
                message: 'shop refused the api key, keeping inventory',
                retry_in_s: 3600
            }
        ]);
        expect(names(inv.find('Opt'))).toEqual(['Opt']);
        clock.t += POLL_MS - MIN;
        await inv.sync();
        expect(requests).toHaveLength(2);
    });

    test('syncs called at once share one request', async () => {
        const { client, requests } = fakeShop({ json: snapshot([]) });
        const { inv } = inventory(client);
        await Promise.all([inv.sync(), inv.sync()]);
        expect(requests).toHaveLength(1);
    });

    test('start schedules the check and runs it at once; stop ends it', async () => {
        const { client, requests } = fakeShop({ json: snapshot([]) });
        const { inv } = inventory(client);
        const jobs: { cron: string; stopped: boolean }[] = [];
        inv.start((cron) => {
            const job = { cron, stopped: false };
            jobs.push(job);
            return { stop: () => (job.stopped = true) };
        });
        inv.start(() => {
            throw new Error('scheduled twice');
        });
        await inv.sync();
        expect(jobs).toEqual([{ cron: TICK, stopped: false }]);
        expect(requests).toHaveLength(1);
        inv.stop();
        expect(jobs[0]!.stopped).toBe(true);
    });
});

describe('MwsinglesInventory defaults', () => {
    // without a key, so nothing is sent
    test('asks the shop with a minute to download, on an in-process cron job', () => {
        const inv = new MwsinglesInventory(null, '');
        const { client } = inv as unknown as {
            client: { baseUrl: string; timeoutMs: number };
        };
        expect(client.baseUrl).toBe('https://mwsingles.com');
        expect(client.timeoutMs).toBe(60_000);
        inv.start();
        inv.stop();
    });
});

describe('MwsinglesInventory file', () => {
    const dirs: string[] = [];
    const scratch = async () => {
        const dir = await mkdtemp(join(tmpdir(), 'mwsingles-'));
        dirs.push(dir);
        return join(dir, 'data', 'mwsingles-inventory.json');
    };
    afterAll(() =>
        Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })))
    );

    test('sits beside the database', () => {
        expect(inventoryPath(join('data', 'cardsearcher.db'))).toBe(
            join('data', 'mwsingles-inventory.json')
        );
    });

    test('a restart starts from the saved snapshot, its ETag and its next time', async () => {
        const file = await scratch();
        const first = fakeShop({
            json: snapshot([offer('Opt')]),
            headers: { ETag: 'W/"v1"' }
        });
        const clock = { t: T0 };
        const now = () => clock.t;
        await new MwsinglesInventory(
            file,
            'key',
            first.client,
            now,
            () => 0
        ).sync();
        expect(await readdir(join(file, '..'))).toEqual([
            'mwsingles-inventory.json'
        ]);

        const second = fakeShop(httpError(304));
        const restarted = new MwsinglesInventory(
            file,
            'key',
            second.client,
            now,
            () => 0
        );
        await restarted.load();
        expect(names(restarted.find('Opt'))).toEqual(['Opt']);
        // not due yet: a reload or redeploy doesn't spend the budget
        await restarted.sync();
        expect(second.requests).toHaveLength(0);
        clock.t += POLL_MS;
        await restarted.sync();
        expect(second.requests[0]!['If-None-Match']).toBe('W/"v1"');
        expect(logs.map((l) => l.message)).toContain('shop inventory loaded');
    });

    test('no file yet, or one that cannot be read, means downloading anew', async () => {
        const file = await scratch();
        const missing = new MwsinglesInventory(file, 'key', fakeShop().client);
        await missing.load();
        expect(() => missing.find('Opt')).toThrow('inventory not loaded');
        expect(logs).toEqual([]);

        for (const content of ['{"offers":', '{"etag":null}']) {
            await Bun.write(file, content);
            const broken = new MwsinglesInventory(
                file,
                'key',
                fakeShop().client
            );
            await broken.load();
            expect(() => broken.find('Opt')).toThrow('inventory not loaded');
        }
        expect(logs).toMatchObject([
            {
                level: 'warn',
                message: 'shop inventory file unreadable, downloading anew'
            },
            {
                level: 'warn',
                message: 'shop inventory file unreadable, downloading anew'
            }
        ]);
    });

    test('a file that cannot be written is logged, and the inventory still serves', async () => {
        const file = await scratch();
        // a directory where the file should be
        await Bun.write(join(file, 'blocker'), '');
        const { client } = fakeShop({ json: snapshot([offer('Opt')]) });
        const inv = new MwsinglesInventory(file, 'key', client);
        await inv.sync();
        expect(names(inv.find('Opt'))).toEqual(['Opt']);
        expect(logs.map((l) => l.message)).toContain(
            'shop inventory not saved'
        );
    });
});

// Through a real ShopClient against a local socket: a connection that closes halfway through the body keeps the last
// inventory. A raw socket, since Bun.serve would fix up a Content-Length the body doesn't reach.
describe('MwsinglesInventory over HTTP', () => {
    let cut = false;
    const requests: string[] = [];
    const server = Bun.listen({
        hostname: 'localhost',
        port: 0,
        socket: {
            data(socket, data) {
                requests.push(data.toString());
                const body = JSON.stringify(
                    snapshot([offer(cut ? 'Daze' : 'Opt')])
                );
                socket.write(
                    'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: W/"v1"\r\n' +
                        `Content-Length: ${body.length}\r\nConnection: close\r\n\r\n` +
                        (cut ? body.slice(0, 40) : body)
                );
                socket.end();
            }
        }
    });
    afterAll(() => server.stop(true));

    test('an interrupted download keeps the inventory', async () => {
        const clock = { t: T0 };
        const inv = new MwsinglesInventory(
            null,
            'key',
            new ShopClient(`http://localhost:${server.port}`),
            () => clock.t,
            () => 0
        );
        await inv.sync();
        cut = true;
        clock.t += POLL_MS;
        await inv.sync();
        expect(names(inv.find('Opt'))).toEqual(['Opt']);
        expect(inv.find('Daze')).toEqual([]);
        expect(logs.at(-1)).toMatchObject({
            message: 'shop inventory sync failed, keeping it'
        });
        expect(requests[1]!.toLowerCase()).toContain('if-none-match: w/"v1"');
        expect(requests[1]!.toLowerCase()).toContain('x-api-key: key');
    });
});
