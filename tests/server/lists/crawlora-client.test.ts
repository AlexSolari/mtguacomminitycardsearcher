import { afterAll, describe, expect, test } from 'bun:test';
import {
    CRAWLORA_IMPORT_QUOTA,
    CRAWLORA_QUOTA,
    CrawloraClient,
    CrawloraQuotaSpent
} from '@/server/lists/crawlora-client';
import { HttpError, ShopClient } from '@/server/outbound/shop-client';
import { fakeApiClient } from '../fake-client';
import { captureLogs } from '../capture-logs';
import { openTestDatabase } from '../test-database';

const logs = captureLogs();
const DAY = 24 * 60 * 60_000;

function crawlora(answer: () => string = () => '{"data":{"cards":[]}}') {
    const requests: { url: string; init: RequestInit }[] = [];
    let now = Date.UTC(2026, 11, 1);
    const client = new CrawloraClient('secret', openTestDatabase(), {
        client: fakeApiClient('https://api.crawlora.net', {
            fetchHtml: async (url, init) => {
                requests.push({ url, init });
                return answer();
            }
        }),
        now: () => now
    });
    return { client, requests, advance: (ms: number) => (now += ms) };
}

describe('CrawloraClient', () => {
    test("asks for an MTGGoldfish deck's paper list with the key, and logs each call with the quota spent", async () => {
        logs.length = 0;
        const { client, requests } = crawlora();
        expect(await client.mtggoldfishDeck('6906342')).toBe(
            '{"data":{"cards":[]}}'
        );
        await client.mtggoldfishDeck('7');
        expect(requests.map((r) => r.url)).toEqual([
            'https://api.crawlora.net/api/v1/mtggoldfish/deck?id=6906342&type=paper',
            'https://api.crawlora.net/api/v1/mtggoldfish/deck?id=7&type=paper'
        ]);
        expect(requests[0]!.init.headers).toEqual({ 'x-api-key': 'secret' });
        expect(logs).toMatchObject([
            {
                level: 'info',
                message: 'crawlora request',
                endpoint: 'mtggoldfish/deck',
                deck: '6906342',
                calls_day: 1,
                calls_month: 1
            },
            { deck: '7', calls_day: 2, calls_month: 2 }
        ]);
        expect(JSON.stringify(logs)).not.toContain('secret');
    });

    test("past the day's 500 calls, nothing is sent until the oldest leaves the day", async () => {
        const { client, requests, advance } = crawlora();
        for (let i = 0; i < 500; i++) await client.mtggoldfishDeck('1');
        logs.length = 0;
        const refused = await client.mtggoldfishDeck('1').catch((e) => e);
        expect(refused).toBeInstanceOf(CrawloraQuotaSpent);
        expect(refused).toMatchObject({ window: 'day', retryAfterMs: DAY });
        expect(requests).toHaveLength(500);
        expect(logs).toMatchObject([
            {
                level: 'warn',
                message: 'crawlora quota spent',
                window: 'day',
                retry_after_min: 24 * 60
            }
        ]);
        advance(DAY);
        await client.mtggoldfishDeck('1');
        expect(requests).toHaveLength(501);
    });

    test("the month allows 2,000 calls, whatever the days'", () => {
        expect(CRAWLORA_QUOTA).toEqual([
            { name: 'day', calls: 500, ms: DAY },
            { name: 'month', calls: 2_000, ms: 31 * DAY }
        ]);
    });

    test("imports have a share of their own, so they can't spend what the nightly refresh needs", async () => {
        const { client, requests, advance } = crawlora();
        const importDeck = () =>
            client.mtggoldfishDeck('1', { forImport: true });
        const [day, month] = CRAWLORA_IMPORT_QUOTA;
        for (let i = 0; i < day!.calls; i++) await importDeck();
        logs.length = 0;
        expect(await importDeck().catch((e) => e)).toMatchObject({
            window: 'day',
            retryAfterMs: DAY
        });
        expect(logs).toMatchObject([
            { message: 'crawlora quota spent', quota: 'imports' }
        ]);
        expect(requests).toHaveLength(day!.calls);
        await client.mtggoldfishDeck('1');
        expect(requests).toHaveLength(day!.calls + 1);

        // the refresh's calls don't use up the imports' share
        for (let sent = day!.calls; sent < month!.calls; sent++) {
            if (sent % day!.calls === 0) advance(DAY);
            await importDeck();
        }
        advance(DAY);
        expect(await importDeck().catch((e) => e)).toMatchObject({
            window: 'month'
        });
        await client.mtggoldfishDeck('1');
    });

    test('an import is refused once the whole plan is spent', async () => {
        const { client, requests } = crawlora();
        for (let i = 0; i < 500; i++) await client.mtggoldfishDeck('1');
        expect(
            await client
                .mtggoldfishDeck('1', { forImport: true })
                .catch((e) => e)
        ).toBeInstanceOf(CrawloraQuotaSpent);
        expect(requests).toHaveLength(500);
    });

    describe('over a real queue', () => {
        let hits = 0;
        const server = Bun.serve({
            port: 0,
            fetch: () => (hits++, new Response('{}'))
        });
        afterAll(() => server.stop(true));

        test('only calls that are sent are counted, not those the queue turns away', async () => {
            const db = openTestDatabase();
            const client = new CrawloraClient('secret', db, {
                client: new ShopClient(`http://localhost:${server.port}`, {
                    intervalMs: 50,
                    maxWaitMs: 100
                })
            });
            const results = await Promise.allSettled(
                Array.from({ length: 50 }, () => client.mtggoldfishDeck('1'))
            );
            expect(results.some((r) => r.status === 'rejected')).toBe(true);
            expect(hits).toBeGreaterThan(0);
            expect(
                db
                    .query<{ n: number }, []>(
                        'SELECT count(*) AS n FROM api_calls'
                    )
                    .get()!.n
            ).toBe(hits);
        });
    });

    test("a refused key is an error to fix; other failures aren't logged here", async () => {
        for (const status of [401, 403, 404, 503]) {
            const { client } = crawlora(() => {
                throw new HttpError(status);
            });
            logs.length = 0;
            expect(
                await client.mtggoldfishDeck('1').catch((e) => e)
            ).toBeInstanceOf(HttpError);
            expect(logs.filter((r) => r.level !== 'info')).toEqual(
                status === 401 || status === 403
                    ? [
                          expect.objectContaining({
                              level: 'error',
                              message: 'crawlora refused the API key',
                              key: 'CRAWLORA_API_KEY',
                              status
                          })
                      ]
                    : []
            );
        }
    });

    test('has a client of its own by default', () => {
        expect(new CrawloraClient('key', openTestDatabase()).deckUrl('1')).toBe(
            'https://api.crawlora.net/api/v1/mtggoldfish/deck?id=1&type=paper'
        );
    });
});
