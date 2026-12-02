import { describe, expect, test } from 'bun:test';
import { HttpError, RequestTimeoutError } from '@/server/outbound/shop-client';
import {
    rejectsInput,
    sendSplittingOnRejection
} from '@/server/outbound/split-on-rejection';

// An API that rejects, with `status`, any request holding an item in `bad`. Records each request, what was sent and
// what failed.
function api(status: number, bad: string[] = ['bad']) {
    const requests: string[][] = [];
    const sent: string[] = [];
    const failed: [string[], unknown][] = [];
    const send = async (items: string[]) => {
        requests.push(items);
        if (items.some((i) => bad.includes(i))) throw new HttpError(status);
        sent.push(...items);
    };
    const fail = (items: string[], err: unknown) => {
        failed.push([items, err]);
    };
    return { send, fail, requests, sent, failed };
}

describe('sendSplittingOnRejection', () => {
    test('a request the API accepts is sent once', async () => {
        const { send, fail, requests, failed } = api(400);
        await sendSplittingOnRejection(['a', 'b'], send, fail);
        expect(requests).toEqual([['a', 'b']]);
        expect(failed).toEqual([]);
    });

    test('a rejected request is split in halves until only the bad item fails', async () => {
        const { send, fail, requests, sent, failed } = api(400);
        await sendSplittingOnRejection(['a', 'b', 'bad', 'c', 'd'], send, fail);
        expect(requests).toEqual([
            ['a', 'b', 'bad', 'c', 'd'],
            ['a', 'b', 'bad'],
            ['a', 'b'],
            ['bad'],
            ['c', 'd']
        ]);
        expect(sent).toEqual(['a', 'b', 'c', 'd']);
        expect(failed).toEqual([[['bad'], expect.any(HttpError)]]);
    });

    test('a failure that is not about the input fails every item at once', async () => {
        for (const status of [401, 403, 429, 500]) {
            const { send, fail, requests, failed } = api(status);
            await sendSplittingOnRejection(['a', 'bad'], send, fail);
            expect(requests).toHaveLength(1);
            expect(failed).toEqual([[['a', 'bad'], expect.any(HttpError)]]);
        }
    });

    // every item rejected: without a cap that's 2n - 1 requests
    test('splits stop once `splits` is spent, the rest failing as they are', async () => {
        const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
        const { send, fail, requests, failed } = api(400, items);
        const splits = { left: 4 };
        await sendSplittingOnRejection(items, send, fail, { splits });
        expect(requests).toEqual([
            items,
            ['a', 'b', 'c', 'd'],
            ['a', 'b'],
            ['c', 'd'],
            ['e', 'f', 'g', 'h']
        ]);
        expect(failed.map(([items]) => items)).toEqual([
            ['a', 'b'],
            ['c', 'd'],
            ['e', 'f', 'g', 'h']
        ]);
        expect(splits.left).toBe(0);
    });

    test('a request nobody waits for any more is not split', async () => {
        const { send, fail, requests, failed } = api(400);
        const caller = new AbortController();
        caller.abort();
        await sendSplittingOnRejection(['a', 'bad'], send, fail, {
            signal: caller.signal
        });
        expect(requests).toEqual([['a', 'bad']]);
        expect(failed).toHaveLength(1);
    });

    test('an error `fail` throws ends the sending', async () => {
        const { send, requests } = api(400);
        const gone = new Error('gone');
        await expect(
            sendSplittingOnRejection(['bad', 'a', 'bad', 'b'], send, () => {
                throw gone;
            })
        ).rejects.toBe(gone);
        expect(requests).toEqual([
            ['bad', 'a', 'bad', 'b'],
            ['bad', 'a'],
            ['bad']
        ]);
    });
});

describe('rejectsInput', () => {
    test('400, 413 and 422 blame the input; other failures do not', () => {
        for (const status of [400, 413, 422])
            expect(rejectsInput(new HttpError(status))).toBe(true);
        for (const status of [401, 403, 404, 429, 500, 503])
            expect(rejectsInput(new HttpError(status))).toBe(false);
        expect(rejectsInput(new RequestTimeoutError('x'))).toBe(false);
        expect(rejectsInput(new Error('x'))).toBe(false);
    });
});
