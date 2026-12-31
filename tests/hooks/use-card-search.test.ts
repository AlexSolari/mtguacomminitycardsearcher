import { useDom } from '../dom';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    spyOn,
    test,
    type Mock
} from 'bun:test';
import { act, renderHook } from '@testing-library/react';
import { useCardSearch } from '@/hooks/use-card-search';
import type { CardResult, SearchResult } from '@/shared/search-result';
import { fakeFetch, streamed } from '../fake-fetch';

useDom();
const fetches = fakeFetch();

// the hook logs a failed search to the console; keep the test output clean
let consoleError: Mock<typeof console.error>;
beforeEach(() => {
    consoleError = spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => consoleError.mockRestore());

const offer = (name: string, price: number): CardResult => ({
    shop: 'gin',
    name,
    url: `https://example.com/${encodeURIComponent(name)}`,
    image: null,
    price
});
const done = (card: string, ...links: CardResult[]): SearchResult => ({
    card,
    links,
    errors: []
});
const line = (index: number, result: SearchResult) =>
    JSON.stringify({ index, result }) + '\n';
const cards = (...names: string[]) => names.map((name) => ({ name, count: 1 }));

// Lets the stream's chunks reach the hook and React render what they set.
const settle = () => act(() => Bun.sleep(5));

// Each search request gets a stream of its own, kept in order for the test to write to. Aborting a request breaks
// its stream, as it does a real fetch's, unless `ignoreAbort`: a stream that goes on after the abort, to check the
// hook drops what arrives late itself.
function streams({ ignoreAbort = false } = {}) {
    const opened: ReturnType<typeof streamed>[] = [];
    fetches.respond(({ signal }) => {
        const s = streamed(ignoreAbort ? undefined : signal);
        opened.push(s);
        return s.response;
    });
    return opened;
}

describe('useCardSearch', () => {
    test('sends the list in one request and fills in each card as its update arrives', async () => {
        const opened = streams();
        const { result } = renderHook(() => useCardSearch());

        let started = false;
        act(() => {
            started = result.current.search([
                { name: 'Sol Ring', count: 2 },
                { name: 'Opt', count: 1 }
            ]);
        });
        expect(started).toBe(true);
        expect(fetches.calls).toHaveLength(1);
        expect(fetches.calls[0]).toMatchObject({
            url: '/api/search',
            method: 'POST',
            body: { cards: ['Sol Ring', 'Opt'] }
        });
        expect(result.current.entries).toEqual([
            { card: 'Sol Ring', count: 2, result: null },
            { card: 'Opt', count: 1, result: null }
        ]);
        expect(result.current.submitting).toBe(true);

        const opt = done('Opt', offer('Opt', 10));
        opened[0]!.write(line(1, opt));
        await settle();
        expect(result.current.entries![0]!.result).toBeNull();
        expect(result.current.entries![1]!.result).toEqual(opt);
        expect(result.current.submitting).toBe(true);

        const sol = done('Sol Ring', offer('Sol Ring', 50));
        opened[0]!.write(line(0, sol));
        opened[0]!.end();
        await settle();
        expect(result.current.entries![0]!.result).toEqual(sol);
        expect(result.current.submitting).toBe(false);
    });

    test('reads a line split across chunks, and a last line without a newline', async () => {
        const opened = streams();
        const { result } = renderHook(() => useCardSearch());
        act(() => void result.current.search(cards('Sol Ring', 'Opt')));

        const first = line(0, done('Sol Ring', offer('Sol Ring', 50)));
        opened[0]!.write(first.slice(0, 20));
        await settle();
        expect(result.current.entries![0]!.result).toBeNull();
        opened[0]!.write(first.slice(20));
        await settle();
        expect(result.current.entries![0]!.result?.links).toHaveLength(1);

        opened[0]!.write(line(1, done('Opt')).trimEnd());
        opened[0]!.end();
        await settle();
        expect(result.current.entries![1]!.result).toEqual(done('Opt'));
        expect(result.current.entries![1]!.result?.errors).toEqual([]);
    });

    test('a partial result shows while its shops are still searching', async () => {
        const opened = streams();
        const { result } = renderHook(() => useCardSearch());
        act(() => void result.current.search(cards('Opt')));

        const partial = {
            ...done('Opt', offer('Opt', 10)),
            pending: ['carton']
        };
        opened[0]!.write(line(0, partial as SearchResult));
        await settle();
        expect(result.current.entries![0]!.result).toEqual(
            partial as SearchResult
        );
        expect(result.current.submitting).toBe(true);
    });

    test('over the limit, every card says to wait, with how long', async () => {
        fetches.respond(
            () =>
                new Response(null, {
                    status: 429,
                    headers: { 'Retry-After': '30' }
                })
        );
        const { result } = renderHook(() => useCardSearch());
        act(() => void result.current.search(cards('Sol Ring', 'Opt')));
        await settle();

        for (const entry of result.current.entries!)
            expect(entry.result).toEqual({
                card: entry.card,
                typed: undefined,
                links: [],
                errors: [
                    { message: 'забагато пошуків, спробуйте ще раз за 30 с' }
                ]
            });
        expect(result.current.submitting).toBe(false);
    });

    test('a server error fails every card with its status', async () => {
        fetches.respond(() => new Response(null, { status: 500 }));
        const { result } = renderHook(() => useCardSearch());
        act(() => void result.current.search(cards('Opt')));
        await settle();

        expect(result.current.entries![0]!.result?.errors).toEqual([
            { message: 'HTTP 500' }
        ]);
    });

    test('a stream that ends early fails the unfinished cards and keeps the finished ones', async () => {
        const opened = streams();
        const { result } = renderHook(() => useCardSearch());
        act(
            () => void result.current.search(cards('Sol Ring', 'Opt', 'Ponder'))
        );

        const sol = done('Sol Ring', offer('Sol Ring', 50));
        const partial: SearchResult = {
            card: 'Opt',
            fullName: 'Opt',
            typed: 'opt',
            links: [offer('Opt', 10)],
            errors: [{ shop: 'carton', message: 'HTTP 502' }],
            pending: ['gin']
        };
        opened[0]!.write(line(0, sol) + line(1, partial));
        opened[0]!.end();
        await settle();

        const [first, second, third] = result.current.entries!;
        expect(first!.result).toEqual(sol);
        // what had come in stays, with the shop's error and the dropped connection
        expect(second!.result).toEqual({
            card: 'Opt',
            fullName: 'Opt',
            typed: 'opt',
            links: [offer('Opt', 10)],
            errors: [
                { shop: 'carton', message: 'HTTP 502' },
                { message: 'connection closed' }
            ]
        });
        expect(third!.result).toEqual({
            card: 'Ponder',
            typed: undefined,
            links: [],
            errors: [{ message: 'connection closed' }]
        });
        expect(result.current.submitting).toBe(false);
    });

    test('a new search aborts the running one and ignores its late updates', async () => {
        const opened = streams({ ignoreAbort: true });
        const { result } = renderHook(() => useCardSearch());
        act(() => void result.current.search(cards('Sol Ring')));
        act(() => void result.current.search(cards('Opt')));

        expect(fetches.calls).toHaveLength(2);
        expect(fetches.calls[0]!.signal?.aborted).toBe(true);
        expect(fetches.calls[1]!.signal?.aborted).toBe(false);

        opened[0]!.write(line(0, done('Sol Ring', offer('Sol Ring', 50))));
        await settle();
        expect(result.current.entries).toEqual([
            { card: 'Opt', count: 1, result: null }
        ]);

        // nor does its end fail the new search's cards
        opened[0]!.end();
        opened[1]!.write(line(0, done('Opt')));
        opened[1]!.end();
        await settle();
        expect(result.current.entries![0]!.result).toEqual(done('Opt'));
        // an abort isn't a failure
        expect(consoleError).not.toHaveBeenCalled();
    });

    test('leaving the page aborts the search', () => {
        streams();
        const { result, unmount } = renderHook(() => useCardSearch());
        act(() => void result.current.search(cards('Sol Ring')));
        unmount();
        expect(fetches.calls[0]!.signal?.aborted).toBe(true);
    });

    test('a longer list sends its first cards first, and puts each answer at its card', async () => {
        const opened = streams();
        const { result } = renderHook(() => useCardSearch());
        const names = ['A', 'B', 'C', 'D', 'E', 'F'];
        act(() => void result.current.search(cards(...names)));

        expect(fetches.calls.map((c) => c.body)).toEqual([
            { cards: ['A', 'B'], urgent: true },
            { cards: ['C', 'D', 'E', 'F'] }
        ]);

        // index is within its own request: index 0 of the second request is card C
        opened[1]!.write(line(0, done('C')) + line(3, done('F')));
        opened[0]!.write(line(1, done('B')));
        await settle();
        expect(
            result.current.entries!.map((e) => e.result?.card ?? null)
        ).toEqual([null, 'B', 'C', null, null, 'F']);
    });

    describe('retry', () => {
        const down = { shop: 'carton' as const, message: 'HTTP 503' };
        const failedOpt = { ...done('Opt', offer('Opt', 10)), errors: [down] };
        const ponder = done('Ponder', offer('Ponder', 5));

        // a finished search for Ponder, Opt and Daze: CartOn failed for Opt, and Daze's answer never came
        async function searched(fromStats = false) {
            const opened = streams();
            const hook = renderHook(() => useCardSearch());
            act(
                () =>
                    void hook.result.current.search(
                        cards('Ponder', 'Opt', 'Daze'),
                        fromStats
                    )
            );
            opened[0]!.write(line(0, ponder) + line(1, failedOpt));
            opened[0]!.end();
            await settle();
            expect(hook.result.current.submitting).toBe(false);
            const retry = () =>
                act(() =>
                    hook.result.current.retry(
                        hook.result.current.entries!,
                        [1, 2]
                    )
                );
            return { ...hook, opened, retry };
        }

        test('sends only the failed cards, keeps their offers meanwhile, and leaves the rest alone', async () => {
            const { result, opened, retry } = await searched();
            const untouched = result.current.entries![0]!.result;
            retry();

            expect(fetches.calls).toHaveLength(2);
            expect(fetches.calls[1]!.body).toEqual({ cards: ['Opt', 'Daze'] });
            expect(result.current.submitting).toBe(true);
            expect(result.current.entries![1]!.result).toEqual({
                ...done('Opt', offer('Opt', 10)),
                pending: ['carton']
            });
            expect(result.current.entries![2]!.result).toBeNull();

            const opt = done('Opt', offer('Opt', 9), offer('Opt', 10));
            const daze = done('Daze', offer('Daze', 7));
            // indexes are within the retry's own request
            opened[1]!.write(line(1, daze) + line(0, opt));
            opened[1]!.end();
            await settle();
            expect(result.current.entries!.map((e) => e.result)).toEqual([
                ponder,
                opt,
                daze
            ]);
            // the same object, so its section doesn't render again
            expect(result.current.entries![0]!.result === untouched).toBe(true);
            expect(result.current.submitting).toBe(false);
        });

        test('one refused by the limit says so, and takes nothing away', async () => {
            const { result, retry } = await searched();
            fetches.respond(
                () =>
                    new Response(null, {
                        status: 429,
                        headers: { 'Retry-After': '30' }
                    })
            );
            retry();
            await settle();

            const refused = {
                message: 'забагато пошуків, спробуйте ще раз за 30 с'
            };
            const [first, opt, daze] = result.current.entries!;
            expect(first!.result).toEqual(ponder);
            expect(opt!.result?.links).toEqual([offer('Opt', 10)]);
            expect(opt!.result?.errors).toEqual([down, refused]);
            expect(daze!.result?.errors).toEqual([refused]);
            expect(result.current.submitting).toBe(false);
        });

        test('a new search aborts it', async () => {
            const { result, retry } = await searched();
            retry();
            act(() => void result.current.search(cards('Brainstorm')));
            expect(fetches.calls[1]!.signal?.aborted).toBe(true);
            await settle();
            expect(result.current.entries).toEqual([
                { card: 'Brainstorm', count: 1, result: null }
            ]);
        });

        test('one of a search the statistics opened is marked too', async () => {
            const { retry } = await searched(true);
            retry();
            expect(fetches.calls[1]!.body).toEqual({
                cards: ['Opt', 'Daze'],
                fromStats: true
            });
        });

        test('is the same function on every render', async () => {
            const { result, rerender } = await searched();
            const before = result.current.retry;
            rerender();
            expect(result.current.retry === before).toBe(true);
        });
    });

    test('an empty list, or one over a request, starts nothing', () => {
        const { result } = renderHook(() => useCardSearch());
        let started = true;
        act(() => {
            started = result.current.search([]);
        });
        expect(started).toBe(false);
        const tooMany = Array.from({ length: 101 }, (_, i) => `Card ${i}`);
        act(() => {
            started = result.current.search(cards(...tooMany));
        });
        expect(started).toBe(false);
        expect(fetches.calls).toHaveLength(0);
        expect(result.current.entries).toBeNull();
        expect(result.current.submitting).toBe(false);
    });
});
