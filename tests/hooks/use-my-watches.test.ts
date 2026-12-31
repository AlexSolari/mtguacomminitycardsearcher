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
import { act, renderHook, waitFor } from '@testing-library/react';
import { useMyWatches } from '@/hooks/use-my-watches';
import type { MyWatches, Watch } from '@/shared/watches';
import { fakeFetch, json, type FetchCall } from '../fake-fetch';

useDom();
const fetches = fakeFetch();

// a 401 reloads the page to sign in again; the test only sees that it asked to
let reload: Mock<() => void>;
beforeEach(() => {
    reload = spyOn(location, 'reload').mockImplementation(() => {});
});
afterEach(() => reload.mockRestore());

const watch = (
    id: number,
    card: string,
    maxPrice: number | null = null
): Watch => ({
    id,
    card,
    maxPrice,
    createdAt: 0,
    expiresAt: 0,
    checkedAt: null,
    notifiedAt: null,
    found: 0,
    fromPrice: null
});
const MINE: MyWatches = { watches: [watch(1, 'Opt', 50)], max: 50, bot: 'bot' };

// GET /api/watches answers MINE; a POST answers what `post` makes of the card
function server(post: (card: string) => Response) {
    let id = 10;
    fetches.respond(({ method, url, body }: FetchCall) => {
        if (method === 'GET' && url === '/api/watches') return json(MINE);
        if (method === 'POST' && url === '/api/watches') {
            const { card, maxPrice } = body as {
                card: string;
                maxPrice: number | null;
            };
            const res = post(card);
            return res.ok
                ? json(watch(card === 'Opt' ? 1 : ++id, card, maxPrice))
                : res;
        }
        if (method === 'DELETE') return new Response(null, { status: 204 });
        return new Response(null, { status: 404 });
    });
}

async function loaded() {
    const hook = renderHook(() => useMyWatches());
    await waitFor(() => expect(hook.result.current.data).toEqual(MINE));
    return hook;
}

const posts = () =>
    fetches.calls.filter((c) => c.method === 'POST').map((c) => c.body);

describe('useMyWatches', () => {
    test('saving a price sends it, and a renewed watch keeps its place', async () => {
        server(() => json(null));
        const { result } = await loaded();

        await act(() => result.current.save('Opt', 70));
        expect(posts()).toEqual([{ card: 'Opt', maxPrice: 70 }]);
        expect(result.current.data!.watches).toEqual([watch(1, 'Opt', 70)]);

        await act(() => result.current.save('Ponder', null));
        expect(result.current.data!.watches.map((w) => w.card)).toEqual([
            'Ponder',
            'Opt'
        ]);
    });

    test("a refused save shows the server's reason", async () => {
        server(() => json({ error: 'too-many' }, 400));
        const { result } = await loaded();
        let saved: Watch | null = watch(0, 'x');
        await act(async () => {
            saved = await result.current.save('Ponder', null);
        });
        expect(saved).toBeNull();
        expect(result.current.error).toStartWith(
            'Ви вже стежите за максимальною кількістю карт.'
        );
    });

    test('too many new cards in a row says to wait', async () => {
        server(() => json({ error: 'too-soon' }, 429));
        const { result } = await loaded();
        await act(() => result.current.save('Ponder', null));
        expect(result.current.error).toStartWith(
            'Забагато нових карт поспіль.'
        );
    });

    test('watching many sends each card at any price, and goes on past a failure', async () => {
        server((card) =>
            card === 'Sol Rnig'
                ? json({ error: 'unknown-card' }, 400)
                : card === 'Ponder'
                  ? new Response(null, { status: 500 })
                  : json(null)
        );
        const { result } = await loaded();

        let outcome!: Awaited<ReturnType<typeof result.current.saveMany>>;
        await act(async () => {
            outcome = await result.current.saveMany([
                'Sol Ring',
                'Sol Rnig',
                'Ponder',
                'Opt'
            ]);
        });

        expect(posts()).toEqual([
            { card: 'Sol Ring', maxPrice: null },
            { card: 'Sol Rnig', maxPrice: null },
            { card: 'Ponder', maxPrice: null },
            { card: 'Opt', maxPrice: null }
        ]);
        expect(outcome.added.map((w) => w.card)).toEqual(['Sol Ring', 'Opt']);
        expect(outcome.failed.map((f) => f.card)).toEqual([
            'Sol Rnig',
            'Ponder'
        ]);
        expect(outcome.failed[0]!.reason).toStartWith('Не знаємо такої карти.');
        expect(outcome.failed[1]!.reason).toStartWith('Не вдалося зв’язатися');
        // a card's failure is in the answer, not the page's error
        expect(result.current.error).toBeNull();
        // the new ones first, latest first; Opt, renewed, moves up with them
        expect(result.current.data!.watches.map((w) => w.card)).toEqual([
            'Opt',
            'Sol Ring'
        ]);
    });

    test('signed out mid-way, watching many stops and reloads the page', async () => {
        server((card) =>
            card === 'Opt' ? new Response(null, { status: 401 }) : json(null)
        );
        const { result } = await loaded();
        await act(async () => {
            await result.current.saveMany(['Sol Ring', 'Opt', 'Ponder']);
        });
        expect(posts()).toHaveLength(2);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    test('removing sends a DELETE and drops the watch', async () => {
        server(() => json(null));
        const { result } = await loaded();
        await act(() => result.current.remove(1));
        expect(fetches.calls.at(-1)).toMatchObject({
            method: 'DELETE',
            url: '/api/watches/1'
        });
        expect(result.current.data!.watches).toEqual([]);
    });
});
