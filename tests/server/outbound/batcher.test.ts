import { describe, expect, test } from 'bun:test';
import {
    Batcher,
    BATCH_WINDOW_MS,
    pairAnswers
} from '@/server/outbound/batcher';
import { HttpError, ShopRequestError } from '@/server/outbound/shop-client';
import { captureLogs } from '../capture-logs';

const logs = captureLogs();

// A batcher whose batches answer only once released, or reject when their signal aborts. `batches` and `signals`
// record what each batch was sent with.
function heldBatcher() {
    const held = Promise.withResolvers<void>();
    const batches: string[][] = [];
    const signals: AbortSignal[] = [];
    const batcher = new Batcher<string, string>(async (items, signal) => {
        batches.push(items);
        signals.push(signal);
        await new Promise<void>((resolve, reject) => {
            held.promise.then(resolve);
            signal.addEventListener('abort', () => reject(signal.reason));
        });
        return items;
    }, 10);
    return { batcher, batches, signals, release: () => held.resolve() };
}

// long enough for the batch window to pass and the batch to go out
const waitForBatch = () => Bun.sleep(BATCH_WINDOW_MS + 20);

describe('Batcher', () => {
    test('an Error in place of a result fails only its item', async () => {
        const batcher = new Batcher<string, string>(
            async (items) =>
                items.map((item) =>
                    item === 'bad' ? new Error('no answer') : item
                ),
            10
        );
        expect(
            await Promise.allSettled(['a', 'bad'].map((i) => batcher.add(i)))
        ).toMatchObject([
            { status: 'fulfilled', value: 'a' },
            { status: 'rejected', reason: { message: 'no answer' } }
        ]);
    });

    test('items that arrive together go out as one batch, each getting its own result', async () => {
        const batches: string[][] = [];
        const batcher = new Batcher<string, string>(async (items) => {
            batches.push(items);
            return items.map((item) => item.toUpperCase());
        }, 10);
        expect(
            await Promise.all(['a', 'b', 'c'].map((i) => batcher.add(i)))
        ).toEqual(['A', 'B', 'C']);
        expect(batches).toEqual([['a', 'b', 'c']]);
    });

    test('batches hold at most maxBatch items, sent one after another', async () => {
        const batches: number[][] = [];
        let inFlight = 0;
        const batcher = new Batcher<number, number>(async (items) => {
            expect(++inFlight).toBe(1);
            batches.push(items);
            await Bun.sleep(5);
            inFlight--;
            return items;
        }, 2);
        await Promise.all([1, 2, 3, 4, 5].map((i) => batcher.add(i)));
        expect(batches).toEqual([[1, 2], [3, 4], [5]]);
    });

    // as CartOn's query score: maxBatch caps the batch's total weight
    test('weighed items fill each batch up to maxBatch, a lighter one passing a heavier one that would not fit', async () => {
        const batches: number[][] = [];
        const batcher = new Batcher<number, number>(
            async (items) => {
                batches.push(items);
                return items;
            },
            10,
            BATCH_WINDOW_MS,
            (item) => item
        );
        await Promise.all([6, 5, 3, 4, 12].map((i) => batcher.add(i)));
        // 12 is heavier than any batch may be, so it goes alone rather than never
        expect(batches).toEqual([[6, 3], [5, 4], [12]]);
    });

    test('items arriving while a batch is out wait, then go together in the next one', async () => {
        const { batcher, batches, release } = heldBatcher();
        const first = batcher.add('a');
        await waitForBatch();
        const later = [batcher.add('b'), batcher.add('c')];
        await waitForBatch();
        expect(batches).toEqual([['a']]);
        release();
        expect(await Promise.all([first, ...later])).toEqual(['a', 'b', 'c']);
        expect(batches).toEqual([['a'], ['b', 'c']]);
    });

    test('an item whose caller already gave up rejects at once, sending nothing', async () => {
        const { batcher, batches } = heldBatcher();
        const caller = new AbortController();
        caller.abort(new Error('gone'));
        await expect(batcher.add('a', caller.signal)).rejects.toThrow('gone');
        await waitForBatch();
        expect(batches).toEqual([]);
    });

    test('an item given up on before its batch is sent leaves the batch', async () => {
        const batches: string[][] = [];
        const batcher = new Batcher<string, string>(async (items) => {
            batches.push(items);
            return items;
        }, 10);
        const caller = new AbortController();
        const abandoned = batcher.add('a', caller.signal);
        const kept = batcher.add('b');
        caller.abort(new Error('gone'));
        await expect(abandoned).rejects.toThrow('gone');
        expect(await kept).toBe('b');
        expect(batches).toEqual([['b']]);
    });

    test('a sent batch is aborted only once every caller in it gives up', async () => {
        const { batcher, signals, release } = heldBatcher();
        const a = new AbortController();
        const b = new AbortController();
        const first = batcher.add('a', a.signal);
        const second = batcher.add('b', b.signal);
        await waitForBatch();
        const [signal] = signals;

        a.abort(new Error('a gone'));
        await expect(first).rejects.toThrow('a gone');
        expect(signal!.aborted).toBe(false); // b still wants the answer

        b.abort(new Error('b gone'));
        await expect(second).rejects.toThrow('b gone');
        expect(signal!.aborted).toBe(true);
        release();
    });

    test("the batch is sent with its own signal, not a caller's", async () => {
        const signals: AbortSignal[] = [];
        const batcher = new Batcher<string, string>(async (items, signal) => {
            signals.push(signal);
            return items;
        }, 10);
        const caller = new AbortController();
        await batcher.add('a', caller.signal);
        expect(signals[0]).not.toBe(caller.signal);
        expect(signals[0]!.aborted).toBe(false);
    });

    // the API rejects any request holding 'bad', as a shop does a junk name
    const rejectingBad = (status: number, batches: string[][] = []) =>
        new Batcher<string, string>(async (items) => {
            batches.push(items);
            if (items.includes('bad')) throw new HttpError(status);
            return items.map((item) => item.toUpperCase());
        }, 10);

    test("a rejected batch is split until only the bad item's request fails", async () => {
        const batches: string[][] = [];
        const batcher = rejectingBad(400, batches);
        const results = await Promise.allSettled(
            ['a', 'b', 'bad', 'c', 'd'].map((i) => batcher.add(i))
        );
        expect(
            results.map((r) => (r.status === 'fulfilled' ? r.value : 'failed'))
        ).toEqual(['A', 'B', 'failed', 'C', 'D']);
        expect(batches).toEqual([
            ['a', 'b', 'bad', 'c', 'd'],
            ['a', 'b', 'bad'],
            ['a', 'b'],
            ['bad'],
            ['c', 'd']
        ]);
    });

    test('a failure that is not about the input fails the whole batch, without retries', async () => {
        for (const status of [401, 403, 429, 500]) {
            const batches: string[][] = [];
            const batcher = rejectingBad(status, batches);
            const results = await Promise.allSettled(
                ['a', 'bad'].map((i) => batcher.add(i))
            );
            expect(results.map((r) => r.status)).toEqual([
                'rejected',
                'rejected'
            ]);
            expect(batches).toHaveLength(1);
        }
    });

    test('a rejected batch nobody waits for any more is not split', async () => {
        const batches: string[][] = [];
        let fail!: () => void;
        const batcher = new Batcher<string, string>((items) => {
            batches.push(items);
            return new Promise((_, reject) => {
                fail = () => reject(new HttpError(400));
            });
        }, 10);
        const caller = new AbortController();
        const results = ['a', 'bad'].map((i) => batcher.add(i, caller.signal));
        await Bun.sleep(BATCH_WINDOW_MS + 10); // the batch is out
        caller.abort();
        fail();
        await Promise.allSettled(results);
        await Bun.sleep(5);
        expect(batches).toEqual([['a', 'bad']]);
    });
});

describe('Batcher urgent items', () => {
    test('an urgent item goes out at once, with whatever was waiting', async () => {
        const batches: string[][] = [];
        const batcher = new Batcher<string, string>(
            async (items) => {
                batches.push(items);
                return items;
            },
            10,
            10_000
        );
        const waiting = batcher.add('a');
        const urgent = batcher.add('b', undefined, true);
        expect(await Promise.all([waiting, urgent])).toEqual(['a', 'b']);
        expect(batches).toEqual([['a', 'b']]);
    });

    test('an urgent item that arrives while a batch is out goes in the next one, right after', async () => {
        const batches: string[][] = [];
        let release!: () => void;
        const held = new Promise<void>((r) => (release = r));
        const batcher = new Batcher<string, string>(
            async (items) => {
                batches.push(items);
                if (batches.length === 1) await held;
                return items;
            },
            10,
            10_000
        );
        const first = batcher.add('a', undefined, true);
        const second = batcher.add('b', undefined, true);
        await Bun.sleep(5);
        expect(batches).toEqual([['a']]);
        release();
        expect(await Promise.all([first, second])).toEqual(['a', 'b']);
        expect(batches).toEqual([['a'], ['b']]);
    });
});

describe('pairAnswers', () => {
    type Answer = { echo?: string; n: number };
    const pair = (names: string[], answers: Answer[] | undefined) =>
        pairAnswers<Answer>('gin', names, answers, (a) => a.echo);
    const unanswered = expect.any(ShopRequestError);

    test('in order, each name gets the answer in its place, quietly', () => {
        expect(
            pair(
                ['Daze', 'Æther Vial'],
                [
                    { echo: 'Daze', n: 0 },
                    { echo: 'aether vial', n: 1 } // echoes compare as normalize()d names
                ]
            )
        ).toEqual([
            { echo: 'Daze', n: 0 },
            { echo: 'aether vial', n: 1 }
        ]);
        expect(logs).toEqual([]);
    });

    test('out of order, each name still gets the answer echoing it', () => {
        expect(
            pair(
                ['Daze', 'Opt'],
                [
                    { echo: 'Opt', n: 1 },
                    { echo: 'Daze', n: 0 }
                ]
            ).map((a) => (a instanceof Error ? a : a.n))
        ).toEqual([0, 1]);
        expect(logs).toMatchObject([
            {
                level: 'warn',
                message: "batch answers don't match the request",
                shop: 'gin',
                moved: 2,
                missing: 0
            }
        ]);
    });

    test('a dropped answer fails only its own name, not the names after it', () => {
        expect(
            pair(
                ['Daze', 'Opt', 'Sol Ring'],
                [
                    { echo: 'Daze', n: 0 },
                    { echo: 'Sol Ring', n: 2 }
                ]
            ).map((a) => (a instanceof Error ? a : a.n))
        ).toEqual([0, unanswered, 2]);
        expect(logs[0]).toMatchObject({ sent: 3, answered: 2, missing: 1 });
    });

    test('answers without an echo pair by position, but only with one per name', () => {
        expect(pair(['Daze', 'Opt'], [{ n: 0 }, { n: 1 }])).toEqual([
            { n: 0 },
            { n: 1 }
        ]);
        expect(pair(['Daze', 'Opt'], [{ n: 0 }])).toEqual([
            unanswered,
            unanswered
        ]);
    });

    // a number would make normalize() throw, failing every name in the batch
    test("an echo that isn't a string counts as none", () => {
        expect(
            pairAnswers('nerdik', ['Daze'], [{ name: 42 }], (a) => a.name)
        ).toEqual([{ name: 42 }]);
    });

    test('no answers at all fail every name', () => {
        expect(pair(['Daze'], undefined)).toEqual([unanswered]);
    });

    test('the same name twice shares its answer', () => {
        expect(
            pair(['Daze', 'daze'], [{ echo: 'Daze', n: 0 }]).map((a) =>
                a instanceof Error ? a : a.n
            )
        ).toEqual([0, 0]);
    });
});
