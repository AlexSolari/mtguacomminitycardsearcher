import { describe, expect, test } from 'bun:test';
import { SMALL_LIST_CARDS, searchRequests } from '@/lib/search-requests';
import { FIRST_REQUEST_CARDS } from '@/shared/search-request';

const names = (n: number) => Array.from({ length: n }, (_, i) => `Card ${i}`);
const shape = (n: number) =>
    searchRequests(names(n)).map(({ start, request }) => [
        start,
        request.cards.length,
        request.urgent ?? false
    ]);

describe('searchRequests', () => {
    test('a small list is one request, not urgent', () => {
        expect(shape(1)).toEqual([[0, 1, false]]);
        expect(shape(SMALL_LIST_CARDS)).toEqual([[0, SMALL_LIST_CARDS, false]]);
    });

    test('a longer list: its first cards in an urgent request of their own, then the rest', () => {
        expect(shape(SMALL_LIST_CARDS + 1)).toEqual([
            [0, FIRST_REQUEST_CARDS, true],
            [
                FIRST_REQUEST_CARDS,
                SMALL_LIST_CARDS + 1 - FIRST_REQUEST_CARDS,
                false
            ]
        ]);
    });

    test('the rest go 100 at a time, in list order', () => {
        const requests = searchRequests(names(250));
        expect(
            requests.map(({ start, request }) => [start, request.cards.length])
        ).toEqual([
            [0, 2],
            [2, 100],
            [102, 100],
            [202, 48]
        ]);
        expect(requests.flatMap((r) => r.request.cards)).toEqual(names(250));
    });

    test('a search from the statistics marks every request', () => {
        const requests = searchRequests(names(150), true);
        expect(requests.map((r) => r.request.fromStats)).toEqual([
            true,
            true,
            true
        ]);
        expect(requests[0]!.request.urgent).toBe(true);
        expect(searchRequests(names(150))[1]!.request).not.toHaveProperty(
            'fromStats'
        );
    });

    test('an empty list sends nothing', () => {
        expect(searchRequests([])).toEqual([]);
    });
});
