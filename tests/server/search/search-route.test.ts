import { describe, expect, test } from 'bun:test';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import type { SearchResult, SearchUpdate } from '@/shared/search-result';
import type { ShopId } from '@/shared/shops';
import {
    FIRST_REQUEST_CARDS,
    MAX_CARDS_PER_REQUEST
} from '@/shared/search-request';
import { CachedCardSearcher } from '@/server/search/cached-card-searcher';
import type { CardSearcher } from '@/server/search/card-searcher';
import { CardSearchService } from '@/server/search/card-search-service';
import { InFlightLimiter } from '@/server/http/in-flight-limiter';
import { RateLimiter } from '@/server/http/rate-limiter';
import { MAX_NAME_LENGTH } from '@/server/search/searchable-name';
import { MAX_SEARCH_BYTES, searchHandler } from '@/server/search/search-route';
import { withSpan } from '@/server/observability/tracing';
import { VisitorIds } from '@/server/observability/visitor-id';
import { captureLogs } from '../capture-logs';
import { captureSpans, idOf, parentOf } from '../capture-spans';

const result = (card: string): SearchResult => ({
    card,
    links: [],
    errors: []
});

// A card search that answers at once, recording what it was asked for.
function fakeSearch() {
    const searched: string[] = [];
    const fullNames: (string | undefined)[] = [];
    return {
        searched,
        fullNames,
        search: async (
            card: string,
            _signal?: AbortSignal,
            _onUpdate?: unknown,
            fullName?: string
        ) => {
            searched.push(card);
            fullNames.push(fullName);
            return result(card);
        }
    };
}

const limits = (shops = 12, batched = 100) => ({
    shops: new InFlightLimiter(shops),
    batched: new InFlightLimiter(batched)
});

// A shop that takes 5 ms per card, recording the most cards it had at once.
function slowShop(shop: ShopId, batched = false) {
    const stats = { active: 0, peak: 0 };
    const searcher: CardSearcher = {
        shop,
        batched,
        search: async () => {
            stats.peak = Math.max(stats.peak, ++stats.active);
            await Bun.sleep(5);
            stats.active--;
            return [];
        }
    };
    return { searcher, stats };
}

const post = (body: unknown, init: RequestInit = {}) =>
    new Request('http://localhost/api/search', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        ...init
    });

async function updates(res: Response): Promise<SearchUpdate[]> {
    const text = await res.text();
    return text
        .split('\n')
        .filter((l) => l !== '')
        .map((l) => JSON.parse(l));
}

// The last line for each card, in list order.
async function finalResults(res: Response) {
    const last = new Map<number, SearchResult>();
    for (const u of await updates(res)) last.set(u.index, u.result);
    return [...last].sort(([a], [b]) => a - b).map(([, r]) => r);
}

const logs = captureLogs();
const spans = captureSpans();
const requestSpans = () => spans().filter((s) => s.name === 'POST /api/search');

describe('searchHandler', () => {
    test('searches each card and streams the results', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const res = await handle(post({ cards: ['Sol Ring', 'Daze'] }), 'a');
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toStartWith(
            'application/x-ndjson'
        );
        expect(await finalResults(res)).toEqual([
            result('Sol Ring'),
            result('Daze')
        ]);
        expect(cardSearch.searched).toEqual(['Sol Ring', 'Daze']);
    });

    test('drops non-strings and names with nothing searchable, and trims the rest', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const res = await handle(
            post({ cards: ['  Sol Ring ', 42, null, '!!!', '   ', 'Daze'] }),
            'a'
        );
        await res.text();
        expect(cardSearch.searched).toEqual(['Sol Ring', 'Daze']);
    });

    test('drops names no card could have: too long, or with injection characters', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const longest = 'x'.repeat(MAX_NAME_LENGTH);
        const res = await handle(
            post({
                cards: [
                    '{"username": {"$ne": null}}',
                    '<machineKey validationKey="[String]" />',
                    'x'.repeat(MAX_NAME_LENGTH + 1),
                    longest,
                    'Kongming, "Sleeping Dragon"',
                    'Who/What/When/Where/Why'
                ]
            }),
            'a'
        );
        await res.text();
        expect(cardSearch.searched).toEqual([
            longest,
            'Kongming, "Sleeping Dragon"',
            'Who/What/When/Where/Why'
        ]);
    });

    test('a malformed body searches nothing', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        for (const body of ['not json', { cards: 'Sol Ring' }, {}]) {
            const res = await handle(post(body), 'a');
            expect(await res.text()).toBe('');
        }
    });

    test('logs the first few names and the count', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        const cards = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
        await (await handle(post({ cards }), 'a')).text();
        expect(logs).toMatchObject([
            {
                level: 'info',
                message: 'search',
                cards: ['A', 'B', 'C', 'D', 'E'],
                count: 7
            }
        ]);
    });

    test('too many cards is a 400, and nothing is searched', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const cards = Array.from(
            { length: MAX_CARDS_PER_REQUEST + 1 },
            (_, i) => `Card ${i}`
        );
        const res = await handle(post({ cards }), 'a');
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
            error: `Too many cards (max ${MAX_CARDS_PER_REQUEST})`
        });
        expect(cardSearch.searched).toEqual([]);
    });

    test('a body over MAX_SEARCH_BYTES is a 413, and nothing is searched', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const res = await handle(
            post({ cards: ['Sol Ring', 'x'.repeat(MAX_SEARCH_BYTES)] }),
            'a'
        );
        expect(res.status).toBe(413);
        expect(cardSearch.searched).toEqual([]);
    });

    test('a full request of the longest names fits', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const cards = Array.from({ length: MAX_CARDS_PER_REQUEST }, (_, i) =>
            `${i}`.padEnd(MAX_NAME_LENGTH, 'ж')
        );
        const res = await handle(post({ cards }), 'a');
        expect(res.status).toBe(200);
        await res.text();
    });

    test('a JSON body is read whatever its content type (curl -d sends a form type)', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const res = await handle(
            post(
                { cards: ['Sol Ring'] },
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded'
                    }
                }
            ),
            'a'
        );
        expect(res.status).toBe(200);
        await res.text();
        expect(cardSearch.searched).toEqual(['Sol Ring']);
    });

    test('names that would be skipped still count toward the limit', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const cards = [
            'Sol Ring',
            ...Array<string>(MAX_CARDS_PER_REQUEST).fill('!!!')
        ];
        expect((await handle(post({ cards }), 'a')).status).toBe(400);
        expect(cardSearch.searched).toEqual([]);
        // and so do entries that aren't names at all
        const junk = [
            'Sol Ring',
            ...Array<number>(MAX_CARDS_PER_REQUEST).fill(1)
        ];
        expect((await handle(post({ cards: junk }), 'a')).status).toBe(400);
    });

    test("a client's cards take turns at each shop; a batched shop gets them all at once", async () => {
        const carton = slowShop('carton');
        const citadel = slowShop('citadel');
        const gin = slowShop('gin', true);
        const handle = searchHandler(
            new CardSearchService([
                carton.searcher,
                citadel.searcher,
                gin.searcher
            ]),
            limits(2)
        );
        const cards = ['A', 'B', 'C', 'D', 'E'];
        await (await handle(post({ cards }), 'a')).text();
        expect(carton.stats.peak).toBe(2);
        expect(citadel.stats.peak).toBe(2);
        expect(gin.stats.peak).toBe(5);
    });

    test('each client has its own turns, across its requests', async () => {
        const carton = slowShop('carton');
        const handle = searchHandler(
            new CardSearchService([carton.searcher]),
            limits(2)
        );
        const cards = ['A', 'B', 'C'];
        await Promise.all(
            ['a', 'a', 'b'].map(async (client) =>
                (await handle(post({ cards }), client)).text()
            )
        );
        // client a: 2 at once over both its requests; client b: 2 more
        expect(carton.stats.peak).toBe(4);
    });

    // a slow shop no longer holds a card's other shops back from the next cards
    test("a shop's pace doesn't depend on the other shops", async () => {
        const order: string[] = [];
        const shop = (id: ShopId, ms: number): CardSearcher => ({
            shop: id,
            search: async (card) => {
                await Bun.sleep(ms);
                order.push(`${id} ${card}`);
                return [];
            }
        });
        const handle = searchHandler(
            new CardSearchService([shop('kartoteka', 30), shop('citadel', 1)]),
            limits(1)
        );
        await (await handle(post({ cards: ['A', 'B'] }), 'a')).text();
        expect(order.slice(0, 2)).toEqual(['citadel A', 'citadel B']);
    });

    test("names that can't be cards get an empty result at once, under their own index", async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        const res = await handle(
            post({ cards: ['Sol Ring', 42, '!!!', 'Daze'] }),
            'a'
        );
        const lines = await updates(res);
        expect(lines[0]).toEqual({ index: 2, result: result('!!!') });
        expect(lines.slice(1)).toEqual([
            { index: 0, result: result('Sol Ring') },
            { index: 3, result: result('Daze') }
        ]);
    });

    test('resolves the whole list at once when the resolver can', async () => {
        const cardSearch = fakeSearch();
        const lists: string[][] = [];
        const handle = searchHandler(cardSearch, limits(), {
            resolve: async () => {
                throw new Error('one by one');
            },
            resolveAll: (cards) => {
                lists.push(cards);
                return cards.map(async (card) => ({
                    name: card.toUpperCase(),
                    fullName: card.toUpperCase()
                }));
            }
        });
        const res = await handle(post({ cards: ['sol ring', 'daze'] }), 'a');
        expect(await finalResults(res)).toEqual([
            { ...result('SOL RING'), typed: 'sol ring' },
            { ...result('DAZE'), typed: 'daze' }
        ]);
        expect(lists).toEqual([['sol ring', 'daze']]);
    });

    test('streams each partial result before the complete one', async () => {
        const handle = searchHandler(
            {
                search: async (card, _signal, onUpdate) => {
                    onUpdate?.({ ...result(card), pending: ['kartoteka'] });
                    await Bun.sleep(5);
                    return result(card);
                }
            },
            limits()
        );
        const res = await handle(post({ cards: ['Sol Ring'] }), 'a');
        expect(await updates(res)).toEqual([
            {
                index: 0,
                result: { ...result('Sol Ring'), pending: ['kartoteka'] }
            },
            { index: 0, result: result('Sol Ring') }
        ]);
    });

    test('a slow card does not hold back a fast one', async () => {
        const handle = searchHandler(
            {
                search: async (card) => {
                    if (card === 'Slow') await Bun.sleep(20);
                    return result(card);
                }
            },
            limits()
        );
        const res = await handle(post({ cards: ['Slow', 'Fast'] }), 'a');
        expect(await updates(res)).toEqual([
            { index: 1, result: result('Fast') },
            { index: 0, result: result('Slow') }
        ]);
    });

    test('a client that disconnects ends the stream, and the search sees the abort', async () => {
        const controller = new AbortController();
        let seen: AbortSignal | undefined;
        const handle = searchHandler(
            {
                search: (_card, signal) => {
                    seen = signal;
                    return new Promise((_, reject) =>
                        signal!.addEventListener('abort', () =>
                            reject(signal!.reason)
                        )
                    );
                }
            },
            limits()
        );
        const res = await handle(
            post({ cards: ['Sol Ring'] }, { signal: controller.signal }),
            'a'
        );
        await Bun.sleep(0);
        controller.abort();
        expect(await res.text()).toBe('');
        expect(seen?.aborted).toBe(true);
        expect(logs).not.toContainEqual(
            expect.objectContaining({ message: 'card search failed' })
        );
    });

    test('searches under the corrected name and keeps the typed one', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits(), {
            resolve: async (card) =>
                card === 'overlord balemurk'
                    ? {
                          name: 'Overlord of the Balemurk',
                          fullName: 'Overlord of the Balemurk',
                          foundBy: 'index'
                      }
                    : card === 'dazee'
                      ? { name: 'Daze', fullName: 'Daze', foundBy: 'scryfall' }
                      : { name: card, fullName: card }
        });
        const res = await handle(
            post({ cards: ['overlord balemurk', 'dazee', 'Opt'] }),
            'a'
        );
        expect(await finalResults(res)).toEqual([
            {
                ...result('Overlord of the Balemurk'),
                fullName: 'Overlord of the Balemurk',
                typed: 'overlord balemurk'
            },
            { ...result('Daze'), fullName: 'Daze', typed: 'dazee' },
            // a name nothing placed has no full name: it's not known to be the whole card's
            result('Opt')
        ]);
        expect(cardSearch.searched).toEqual([
            'Overlord of the Balemurk',
            'Daze',
            'Opt'
        ]);
        // a message per source, and none for a name searched as typed
        expect(
            logs
                .filter((l) => l.message.startsWith('name corrected'))
                .map(({ message, typed, card }) => ({ message, typed, card }))
        ).toEqual([
            {
                message: 'name corrected locally',
                typed: 'overlord balemurk',
                card: 'Overlord of the Balemurk'
            },
            {
                message: 'name corrected via scryfall',
                typed: 'dazee',
                card: 'Daze'
            }
        ]);
    });

    test('asks the shops for Scryfall’s spelling, and answers with the typed one', async () => {
        const searched: string[] = [];
        const handle = searchHandler(
            {
                search: async (card, _signal, onUpdate) => {
                    searched.push(card);
                    onUpdate?.({ ...result(card), pending: ['kartoteka'] });
                    return result(card);
                }
            },
            limits(),
            {
                resolve: async (card) =>
                    card === 'Lorien Revealed'
                        ? {
                              name: card,
                              fullName: 'Lórien Revealed',
                              foundBy: 'index'
                          }
                        : card === 'insectile aberration'
                          ? {
                                name: card,
                                fullName:
                                    'Delver of Secrets // Insectile Aberration',
                                foundBy: 'index'
                            }
                          : { name: card, fullName: card }
            }
        );
        const res = await handle(
            post({
                cards: ['Lorien Revealed', 'insectile aberration', 'sol rnig']
            }),
            'a'
        );
        // a face stays that face; a name nothing placed goes out as typed
        const lines = await updates(res);
        expect(searched.sort()).toEqual([
            'Insectile Aberration',
            'Lórien Revealed',
            'sol rnig'
        ]);
        expect(lines).toHaveLength(6);
        for (const { index, result } of lines) {
            expect(result.card).toBe(
                ['Lorien Revealed', 'insectile aberration', 'sol rnig'][index]!
            );
            // not a correction: the name was right
            expect(result.typed).toBeUndefined();
        }
        expect(
            logs.filter((l) => l.message.startsWith('name corrected'))
        ).toEqual([]);
    });

    test("passes the card's full name along for the shops that need it", async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits(), {
            resolve: async () => ({
                name: 'Bonecrusher Giant',
                fullName: 'Bonecrusher Giant // Stomp'
            })
        });
        await (await handle(post({ cards: ['bonecrusher'] }), 'a')).text();
        expect(cardSearch.searched).toEqual(['Bonecrusher Giant']);
        expect(cardSearch.fullNames).toEqual(['Bonecrusher Giant // Stomp']);
    });

    test('without a resolver, the full name is the name as sent', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(cardSearch, limits());
        await (await handle(post({ cards: ['Daze'] }), 'a')).text();
        expect(cardSearch.fullNames).toEqual(['Daze']);
    });

    test('partial results keep the typed and full names too', async () => {
        const handle = searchHandler(
            {
                search: async (card, _signal, onUpdate) => {
                    onUpdate?.({ ...result(card), pending: ['kartoteka'] });
                    return result(card);
                }
            },
            limits(),
            {
                resolve: async () => ({
                    name: 'Overlord of the Balemurk',
                    fullName: 'Overlord of the Balemurk',
                    foundBy: 'index'
                })
            }
        );
        const res = await handle(post({ cards: ['overlord balemurk'] }), 'a');
        const lines = await updates(res);
        expect(lines).toHaveLength(2);
        for (const { result } of lines)
            expect(result).toMatchObject({
                typed: 'overlord balemurk',
                fullName: 'Overlord of the Balemurk'
            });
    });

    test("any other failure becomes the card's error, and the other cards still stream", async () => {
        const handle = searchHandler(
            {
                search: async (card) => {
                    if (card === 'Sol Ring') throw new Error('boom');
                    return result(card);
                }
            },
            limits()
        );
        const res = await handle(post({ cards: ['Sol Ring', 'Daze'] }), 'a');
        expect(await finalResults(res)).toEqual([
            { card: 'Sol Ring', links: [], errors: [{ message: 'boom' }] },
            result('Daze')
        ]);
        expect(logs).toContainEqual(
            expect.objectContaining({
                level: 'error',
                message: 'card search failed',
                card: 'Sol Ring',
                error: expect.objectContaining({ message: 'boom' })
            })
        );
    });
});

describe('searchHandler spans', () => {
    test('the request span lasts until the stream closes, and the search runs inside it', async () => {
        const handle = searchHandler(
            {
                // stands in for a shop request
                search: (card) =>
                    withSpan('GET shop', SpanKind.CLIENT, {}, async () => {
                        await Bun.sleep(10);
                        return result(card);
                    })
            },
            limits()
        );
        const res = await handle(post({ cards: ['Sol Ring'] }), 'a');
        // the Response is back, but the search is still running
        expect(requestSpans()).toHaveLength(0);
        await res.text();
        const [request] = requestSpans();
        expect(request).toMatchObject({
            kind: SpanKind.SERVER,
            attributes: {
                'http.request.method': 'POST',
                'url.path': '/api/search',
                'http.response.status_code': 200,
                'search.cards': 'Sol Ring',
                'search.card_count': 1
            },
            status: { code: SpanStatusCode.UNSET }
        });
        const shop = spans().find((s) => s.name === 'GET shop')!;
        expect(parentOf(shop)).toBe(idOf(request!));
    });

    test("the span and the log carry the visitor's daily id", async () => {
        const visitors = new VisitorIds(undefined, () => 'salt');
        const handle = searchHandler(
            fakeSearch(),
            limits(),
            undefined,
            visitors
        );
        const req = post({ cards: ['Sol Ring'] });
        req.headers.set('user-agent', 'Firefox');
        await (await handle(req, '1.2.3.4')).text();
        const id = new VisitorIds(undefined, () => 'salt').id(
            '1.2.3.4',
            'Firefox'
        );
        expect(requestSpans()[0]!.attributes['visitor.id']).toBe(id);
        expect(logs).toMatchObject([{ message: 'search', visitor: id }]);
    });

    test('a request too large still carries the visitor id', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        const res = await handle(
            post({ cards: ['x'.repeat(MAX_SEARCH_BYTES)] }),
            'a'
        );
        expect(res.status).toBe(413);
        expect(requestSpans()[0]!.attributes['visitor.id']).toBeString();
    });

    test('the span names every card, even past what the log line shows', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        const cards = ['A1', 'B2', 'C3', 'D4', 'E5', 'F6'];
        await (await handle(post({ cards }), 'a')).text();
        expect(requestSpans()[0]!.attributes).toMatchObject({
            'search.cards': 'A1; B2; C3; D4; E5; F6',
            'search.card_count': 6
        });
    });

    test('the span counts name corrections by source', async () => {
        const handle = searchHandler(fakeSearch(), limits(), {
            resolve: async (card) =>
                card.startsWith('typo')
                    ? { name: 'Daze', fullName: 'Daze', foundBy: 'scryfall' }
                    : card === 'sol rin'
                      ? {
                            name: 'Sol Ring',
                            fullName: 'Sol Ring',
                            foundBy: 'index'
                        }
                      : { name: card, fullName: card }
        });
        await (
            await handle(
                post({ cards: ['typo 1', 'typo 2', 'sol rin', 'Opt'] }),
                'a'
            )
        ).text();
        expect(requestSpans()[0]!.attributes).toMatchObject({
            'search.names_corrected_index': 1,
            'search.names_corrected_scryfall': 2
        });
    });

    test('a search with nothing corrected has no correction counts', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        await (await handle(post({ cards: ['Opt'] }), 'a')).text();
        const { attributes } = requestSpans()[0]!;
        expect(attributes['search.names_corrected_index']).toBeUndefined();
        expect(attributes['search.names_corrected_scryfall']).toBeUndefined();
    });

    test('too many cards ends the span with a 400', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        const cards = Array.from(
            { length: MAX_CARDS_PER_REQUEST + 1 },
            (_, i) => `Card ${i}`
        );
        await handle(post({ cards }), 'a');
        expect(requestSpans()).toMatchObject([
            { attributes: { 'http.response.status_code': 400 } }
        ]);
    });

    test("a card's failure is an event on the span, and marks it as an error", async () => {
        const handle = searchHandler(
            {
                search: async (card) => {
                    if (card === 'Sol Ring') throw new Error('boom');
                    return result(card);
                }
            },
            limits()
        );
        await (await handle(post({ cards: ['Sol Ring', 'Daze'] }), 'a')).text();
        const [request] = requestSpans();
        expect(request!.status.code).toBe(SpanStatusCode.ERROR);
        expect(request!.events).toMatchObject([
            {
                name: 'card search failed',
                attributes: { card: 'Sol Ring', 'exception.message': 'boom' }
            }
        ]);
    });

    test('a client that disconnects ends the span with an `aborted` event, not an error', async () => {
        const controller = new AbortController();
        const handle = searchHandler(
            {
                search: (_card, signal) =>
                    new Promise((_, reject) =>
                        signal!.addEventListener('abort', () =>
                            reject(signal!.reason)
                        )
                    )
            },
            limits()
        );
        const res = await handle(
            post({ cards: ['Sol Ring'] }, { signal: controller.signal }),
            'a'
        );
        await Bun.sleep(0);
        controller.abort();
        await res.text();
        const [request] = requestSpans();
        expect(request!.status.code).toBe(SpanStatusCode.UNSET);
        expect(request!.events.map((e) => e.name)).toEqual(['aborted']);
    });

    test('a handler that throws ends the span as an error', async () => {
        const handle = searchHandler(fakeSearch(), limits());
        const req = post({ cards: ['Sol Ring'] });
        // a failed read is caught (readText gives null); `body` throwing outright stands in for an unexpected failure
        Object.defineProperty(req, 'body', {
            get: () => {
                throw new Error('broken');
            }
        });
        await expect(handle(req, 'a')).rejects.toThrow('broken');
        expect(requestSpans()[0]!.status.code).toBe(SpanStatusCode.ERROR);
    });
});

describe('searchHandler client limits', () => {
    const clientLimits = (capacity: number, maxPendingCards = 1000) => ({
        rate: new RateLimiter([{ capacity, refillMs: 60_000 }]),
        maxPendingCards
    });

    test('a client over its rate gets a 429 with Retry-After, and nothing is searched', async () => {
        const cardSearch = fakeSearch();
        const handle = searchHandler(
            cardSearch,
            limits(),
            undefined,
            undefined,
            clientLimits(3)
        );
        await (await handle(post({ cards: ['Sol Ring', 'Daze'] }), 'a')).text();
        const res = await handle(
            post({ cards: ['Brainstorm', 'Ponder'] }),
            'a'
        );
        expect(res.status).toBe(429);
        // one token left; the second comes back in 20 s
        expect(res.headers.get('Retry-After')).toBe('20');
        expect(await res.json()).toEqual({
            error: 'Too many searches',
            retryAfter: 20
        });
        expect(cardSearch.searched).toEqual(['Sol Ring', 'Daze']);
        expect(logs.at(-1)).toMatchObject({
            message: 'search refused',
            reason: 'rate',
            count: 2,
            visitor: expect.any(String)
        });
        expect(requestSpans().at(-1)!.attributes).toMatchObject({
            'http.response.status_code': 429
        });

        // another client has its own
        const other = await handle(post({ cards: ['Ponder'] }), 'b');
        expect(other.status).toBe(200);
    });

    test('names that are skipped cost nothing', async () => {
        const handle = searchHandler(
            fakeSearch(),
            limits(),
            undefined,
            undefined,
            clientLimits(1)
        );
        for (let i = 0; i < 3; i++) {
            const res = await handle(post({ cards: ['!!!', ''] }), 'a');
            expect(res.status).toBe(200);
            await res.text();
        }
        expect((await handle(post({ cards: ['Sol Ring'] }), 'a')).status).toBe(
            200
        );
    });

    test('a client with too many cards still pending is turned away until they finish', async () => {
        const gate = Promise.withResolvers<void>();
        const searched: string[] = [];
        const handle = searchHandler(
            {
                search: async (card: string) => {
                    searched.push(card);
                    await gate.promise;
                    return result(card);
                }
            },
            limits(),
            undefined,
            undefined,
            clientLimits(1000, 3)
        );
        const first = await handle(post({ cards: ['Sol Ring', 'Daze'] }), 'a');
        const refused = await handle(
            post({ cards: ['Brainstorm', 'Ponder'] }),
            'a'
        );
        expect(refused.status).toBe(429);
        expect(refused.headers.get('Retry-After')).toBe('1');
        expect(logs.at(-1)).toMatchObject({ reason: 'pending' });
        // one more fits
        const third = await handle(post({ cards: ['Ponder'] }), 'a');
        expect(third.status).toBe(200);

        gate.resolve();
        await Promise.all([first.text(), third.text()]);
        const after = await handle(
            post({ cards: ['Brainstorm', 'Ponder'] }),
            'a'
        );
        expect(after.status).toBe(200);
        await after.text();
        expect(searched).toEqual([
            'Sol Ring',
            'Daze',
            'Ponder',
            'Brainstorm',
            'Ponder'
        ]);
    });

    test('a cancelled search stops counting as pending', async () => {
        const handle = searchHandler(
            {
                search: (card: string, signal?: AbortSignal) =>
                    new Promise<SearchResult>((_, reject) =>
                        signal!.addEventListener('abort', () =>
                            reject(signal!.reason)
                        )
                    )
            },
            limits(),
            undefined,
            undefined,
            clientLimits(1000, 2)
        );
        const controller = new AbortController();
        const first = await handle(
            post(
                { cards: ['Sol Ring', 'Daze'] },
                { signal: controller.signal }
            ),
            'a'
        );
        expect((await handle(post({ cards: ['Ponder'] }), 'a')).status).toBe(
            429
        );
        controller.abort();
        await first.text().catch(() => {});
        await Bun.sleep(0);
        expect((await handle(post({ cards: ['Ponder'] }), 'a')).status).toBe(
            200
        );
    });
});

describe('searchHandler first cards', () => {
    // a search that records whether each card was marked urgent
    function urgencySearch() {
        const urgent: Record<string, boolean | undefined> = {};
        return {
            urgent,
            search: async (
                card: string,
                _signal?: AbortSignal,
                _onUpdate?: unknown,
                _fullName?: string,
                _limit?: unknown,
                isUrgent?: boolean
            ) => {
                urgent[card] = isUrgent;
                return result(card);
            }
        };
    }

    test('a request marked urgent is a search’s first cards: they are urgent', async () => {
        const cardSearch = urgencySearch();
        const handle = searchHandler(cardSearch, limits());
        await (
            await handle(
                post({ cards: ['Sol Ring', 'Daze'], urgent: true }),
                'a'
            )
        ).text();
        expect(cardSearch.urgent).toEqual({ 'Sol Ring': true, Daze: true });
    });

    test('a short request without the mark is not', async () => {
        const cardSearch = urgencySearch();
        const handle = searchHandler(cardSearch, limits());
        await (await handle(post({ cards: ['Sol Ring'] }), 'a')).text();
        await (
            await handle(post({ cards: ['Daze'], urgent: 'yes' }), 'a')
        ).text();
        expect(cardSearch.urgent).toEqual({ 'Sol Ring': false, Daze: false });
    });

    // a client can't mark a whole list urgent; skipped names don't take an urgent place
    test(`only the first ${FIRST_REQUEST_CARDS} searched cards of a marked request are urgent`, async () => {
        const cardSearch = urgencySearch();
        const handle = searchHandler(cardSearch, limits());
        await (
            await handle(
                post({
                    cards: ['!!!', 'Sol Ring', 'Daze', 'Opt'],
                    urgent: true
                }),
                'a'
            )
        ).text();
        expect(cardSearch.urgent).toEqual({
            'Sol Ring': true,
            Daze: true,
            Opt: false
        });
    });
});

describe('searchHandler cache counts', () => {
    test("the search's span counts the shop lookups the result cache answered", async () => {
        const handle = searchHandler(
            new CardSearchService([
                new CachedCardSearcher(slowShop('carton').searcher),
                new CachedCardSearcher(slowShop('citadel').searcher)
            ]),
            limits()
        );
        await (await handle(post({ cards: ['Sol Ring', 'Daze'] }), 'a')).text();
        await (await handle(post({ cards: ['Sol Ring', 'Opt'] }), 'a')).text();
        expect(requestSpans().map((s) => s.attributes)).toMatchObject([
            { 'cache.misses': 4 },
            { 'cache.hits': 2, 'cache.misses': 2 }
        ]);
        expect(requestSpans()[0]!.attributes).not.toHaveProperty('cache.hits');
    });
});

describe('searchHandler records', () => {
    const recorder = () => {
        const recorded: { visitor: string; card: string; known: boolean }[] =
            [];
        return {
            recorded,
            record: (visitor: string, result: SearchResult, known: boolean) =>
                recorded.push({ visitor, card: result.card, known })
        };
    };
    // a fixed salt, so the expected visitor id can be computed
    const visitors = () => new VisitorIds(undefined, () => 'salt');

    test('each finished card, with the visitor id and whether the name was placed; skipped names are not', async () => {
        const { recorded, record } = recorder();
        const handle = searchHandler(
            fakeSearch(),
            limits(),
            {
                resolve: async (card) =>
                    card === 'dazee'
                        ? { name: 'Daze', fullName: 'Daze', foundBy: 'index' }
                        : { name: card, fullName: card }
            },
            visitors(),
            undefined,
            record
        );
        await (
            await handle(
                post(
                    { cards: ['dazee', 'Not A Card', '!!!'] },
                    { headers: { 'user-agent': 'Firefox' } }
                ),
                'a'
            )
        ).text();
        const visitor = visitors().id('a', 'Firefox');
        expect(recorded).toEqual([
            { visitor, card: 'Daze', known: true },
            { visitor, card: 'Not A Card', known: false }
        ]);
    });

    test('a search opened from the statistics is not recorded, so browsing them does not count; it is still searched', async () => {
        const { recorded, record } = recorder();
        const handle = searchHandler(
            fakeSearch(),
            limits(),
            undefined,
            undefined,
            undefined,
            record
        );
        const res = await handle(
            post({ cards: ['Sol Ring'], fromStats: true }),
            'a'
        );
        expect(await finalResults(res)).toEqual([result('Sol Ring')]);
        expect(recorded).toEqual([]);
        // anything but true counts
        await (
            await handle(post({ cards: ['Opt'], fromStats: 'yes' }), 'a')
        ).text();
        expect(recorded.map((r) => r.card)).toEqual(['Opt']);
    });

    test('an aborted search is not recorded: its shops may not all have answered', async () => {
        const { recorded, record } = recorder();
        const controller = new AbortController();
        const handle = searchHandler(
            {
                search: async (card, signal) => {
                    await new Promise((r) =>
                        signal!.addEventListener('abort', r)
                    );
                    return result(card);
                }
            },
            limits(),
            undefined,
            undefined,
            undefined,
            record
        );
        const res = await handle(
            post({ cards: ['Sol Ring'] }, { signal: controller.signal }),
            'a'
        );
        await Bun.sleep(0);
        controller.abort();
        await res.text();
        await Bun.sleep(0);
        expect(recorded).toEqual([]);
    });

    test('a recorder that fails is logged, and the search goes on', async () => {
        const handle = searchHandler(
            fakeSearch(),
            limits(),
            undefined,
            undefined,
            undefined,
            () => {
                throw new Error('disk full');
            }
        );
        const res = await handle(post({ cards: ['Sol Ring'] }), 'a');
        expect(await finalResults(res)).toEqual([result('Sol Ring')]);
        expect(logs).toContainEqual(
            expect.objectContaining({
                level: 'warn',
                message: 'search not recorded'
            })
        );
    });
});
