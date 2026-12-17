import { describe, expect, test } from 'bun:test';
import {
    ListReader,
    ListRefreshFailure,
    MAX_LIST_ROWS
} from '@/server/lists/list-reader';
import type { ListSource } from '@/server/lists/list-link';
import { CrawloraClient } from '@/server/lists/crawlora-client';
import { HttpError } from '@/server/outbound/shop-client';
import { fakeApiClient } from '../fake-client';
import { captureLogs } from '../capture-logs';
import { html } from '../parser-fixtures';
import { openTestDatabase } from '../test-database';

const logs = captureLogs();

// Clients that answer every page with `answer` (or throw it), recording the URLs asked for and the headers sent.
// With `crawloraKey`, MTGGoldfish's lists are read through a CrawloraClient.
function reader(answer: () => Promise<string> | string, crawloraKey?: string) {
    const urls: string[] = [];
    const headers: unknown[] = [];
    const client = (base: string) =>
        fakeApiClient(base, {
            fetchHtml: async (url, init) => {
                urls.push(url);
                headers.push(init?.headers);
                return answer();
            }
        });
    return {
        reader: new ListReader({
            crawlora: crawloraKey
                ? new CrawloraClient(crawloraKey, openTestDatabase(), {
                      client: client('https://api.crawlora.net')
                  })
                : undefined,
            clients: {
                mtggoldfish: client('https://www.mtggoldfish.com'),
                manabox: client('https://manabox.app'),
                moxfield: client('https://api2.moxfield.com')
            }
        }),
        urls,
        headers
    };
}

const failure = (promise: Promise<unknown>) =>
    promise.then(
        () => {
            throw new Error('expected a failure');
        },
        (err) => {
            expect(err).toBeInstanceOf(ListRefreshFailure);
            return (err as ListRefreshFailure).reason;
        }
    );

const goldfishPage = (lines: string[]) =>
    `<textarea name="deck" id="deck">${lines.join('\n')}</textarea>`;

describe('ListReader', () => {
    test("reads MTGGoldfish lists from the proxy printer, ManaBox's from the deck page, Moxfield's from its API", async () => {
        const pages: Record<ListSource, string> = {
            mtggoldfish: await html('mtggoldfish-proxies.html'),
            manabox: await html('manabox-deck.html'),
            moxfield: await html('moxfield-deck.json')
        };
        let source: ListSource = 'mtggoldfish';
        const { reader: r, urls, headers } = reader(() => pages[source]);
        const goldfish = await r.read({
            source: 'mtggoldfish',
            ref: '6906342'
        });
        expect(goldfish.cards.length).toBeGreaterThan(10);
        source = 'manabox';
        const manabox = await r.read({ source: 'manabox', ref: 'abc' });
        expect(manabox.title).toBeString();
        expect(manabox.cards[0]?.usd).toBeNumber();
        source = 'moxfield';
        const moxfield = await r.read({ source: 'moxfield', ref: 'abc' });
        expect(moxfield.title).toBeString();
        expect(moxfield.cards[0]?.scryfallId).toBeString();
        expect(urls).toEqual([
            'https://www.mtggoldfish.com/proxies/new?id=6906342',
            'https://manabox.app/decks/abc',
            'https://api2.moxfield.com/v3/decks/all/abc'
        ]);
        // only Moxfield's read carries a User-Agent of its own (the stopgap in list-link.ts)
        expect(headers).toEqual([
            undefined,
            undefined,
            { 'User-Agent': 'PostmanRuntime/7.31.1' }
        ]);
    });

    test('a 404 is a list that no longer exists; any other failure, a source not answering', async () => {
        const link = { source: 'manabox', ref: 'gone' } as const;
        expect(
            await failure(
                reader(() => {
                    throw new HttpError(404);
                }).reader.read(link)
            )
        ).toBe('not-found');
        expect(
            await failure(
                reader(() => {
                    throw new HttpError(503);
                }).reader.read(link)
            )
        ).toBe('unavailable');
    });

    test('a page without the list is a redesign: unreadable, and logged', async () => {
        logs.length = 0;
        const { reader: r } = reader(() => '<html>Just a moment…</html>');
        expect(await failure(r.read({ source: 'mtggoldfish', ref: '1' }))).toBe(
            'unreadable'
        );
        expect(logs).toMatchObject([
            {
                level: 'warn',
                message: 'list parser found nothing',
                source: 'mtggoldfish',
                url: 'https://www.mtggoldfish.com/proxies/new?id=1'
            }
        ]);
    });

    test(`a list may have ${MAX_LIST_ROWS} rows`, async () => {
        const rows = (n: number) =>
            Array.from({ length: n }, (_, i) => `1 Card ${i}`);
        const link = { source: 'mtggoldfish', ref: '1' } as const;
        expect(
            (
                await reader(() =>
                    goldfishPage(rows(MAX_LIST_ROWS))
                ).reader.read(link)
            ).cards
        ).toHaveLength(MAX_LIST_ROWS);
        expect(
            await failure(
                reader(() => goldfishPage(rows(MAX_LIST_ROWS + 1))).reader.read(
                    link
                )
            )
        ).toBe('too-large');
    });

    test('by default each source has its own client', () => {
        expect(() => new ListReader()).not.toThrow();
        expect(
            () =>
                new ListReader({
                    crawlora: new CrawloraClient('key', openTestDatabase())
                })
        ).not.toThrow();
    });

    test("with a Crawlora key, MTGGoldfish's lists are read from Crawlora's deck API, with the key", async () => {
        const answer = JSON.stringify({
            code: 200,
            data: {
                cards: [
                    {
                        quantity: 2,
                        section: 'main',
                        card: {
                            card_id: 'Lotus Bloom [PRM-PRE] (F)',
                            name: 'Lotus Bloom'
                        }
                    }
                ]
            }
        });
        const { reader: r, urls, headers } = reader(() => answer, 'secret');
        const list = await r.read({ source: 'mtggoldfish', ref: '6906342' });
        expect(list.cards).toEqual([
            {
                name: 'Lotus Bloom',
                quantity: 2,
                finish: 'foil',
                promo: 'PRE',
                variant: 'promo'
            }
        ]);
        expect(urls).toEqual([
            'https://api.crawlora.net/api/v1/mtggoldfish/deck?id=6906342&type=paper'
        ]);
        expect(headers).toEqual([{ 'x-api-key': 'secret' }]);
        // the other sources are read as without it
        await r.read({ source: 'manabox', ref: 'abc' }).catch(() => {});
        expect(urls[1]).toBe('https://manabox.app/decks/abc');
    });

    test("a key Crawlora refuses is an error to fix (the key isn't logged); the list is unavailable", async () => {
        for (const status of [401, 403]) {
            logs.length = 0;
            const { reader: r } = reader(() => {
                throw new HttpError(status);
            }, 'secret');
            expect(
                await failure(r.read({ source: 'mtggoldfish', ref: '1' }))
            ).toBe('unavailable');
            expect(logs.filter((r) => r.level === 'error')).toMatchObject([
                {
                    message: 'crawlora refused the API key',
                    key: 'CRAWLORA_API_KEY',
                    status
                }
            ]);
            expect(JSON.stringify(logs)).not.toContain('secret');
        }
        // a deck Crawlora can't find is gone, as at MTGGoldfish
        logs.length = 0;
        const { reader: r } = reader(() => {
            throw new HttpError(404);
        }, 'secret');
        expect(await failure(r.read({ source: 'mtggoldfish', ref: '1' }))).toBe(
            'not-found'
        );
        expect(logs.filter((r) => r.level !== 'info')).toEqual([]);
    });

    test("Crawlora's spent quota fails the list as unavailable, without a request", async () => {
        const urls: string[] = [];
        const db = openTestDatabase();
        for (let i = 0; i < 500; i++)
            db.run('INSERT INTO api_calls (service, at) VALUES (?, ?)', [
                'crawlora',
                Date.now()
            ]);
        const r = new ListReader({
            crawlora: new CrawloraClient('secret', db, {
                client: fakeApiClient('https://api.crawlora.net', {
                    fetchHtml: async (url) => {
                        urls.push(url);
                        return '{}';
                    }
                })
            })
        });
        expect(await failure(r.read({ source: 'mtggoldfish', ref: '1' }))).toBe(
            'unavailable'
        );
        expect(urls).toEqual([]);
    });

    test('without a key, a refused page is only unavailable', async () => {
        logs.length = 0;
        const { reader: r } = reader(() => {
            throw new HttpError(403);
        });
        expect(await failure(r.read({ source: 'mtggoldfish', ref: '1' }))).toBe(
            'unavailable'
        );
        expect(logs).toEqual([]);
    });
});
