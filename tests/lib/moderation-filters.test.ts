import { describe, expect, test } from 'bun:test';
import type { ModeratedList } from '@/shared/account';
import {
    filterLists,
    sortLists,
    toggleFilter,
    viewFromUrl,
    viewParams,
    type ListFilter
} from '@/lib/moderation-filters';

const list = (
    id: number,
    over: Partial<ModeratedList> = {},
    owner: Partial<ModeratedList['owner']> = {}
): ModeratedList => ({
    id,
    source: 'moxfield',
    url: `https://www.moxfield.com/decks/list${id}`,
    title: `List ${id}`,
    status: 'approved',
    createdAt: id,
    fetchedAt: 1000,
    cardCount: 10,
    lastError: null,
    usdRate: null,
    post: null,
    reviewedAt: null,
    expired: false,
    ...over,
    owner: {
        id: 7,
        username: 'trader',
        displayName: 'Trader',
        banned: false,
        joined: true,
        usdRate: 40,
        ...owner
    }
});

const ids = (lists: ModeratedList[]) => lists.map((l) => l.id);
const filtered = (lists: ModeratedList[], ...filters: ListFilter[]) =>
    ids(filterLists(lists, new Set(filters)));

describe('filterLists', () => {
    const lists = [
        list(1),
        list(2, { lastError: 'not-found', source: 'manabox' }),
        list(3, { lastError: 'unavailable', fetchedAt: null, cardCount: 0 }),
        list(4, { fetchedAt: 2000, cardCount: 0, source: 'mtggoldfish' }),
        list(
            5,
            { post: { url: 'https://t.me/c/1', chat: 'MTG' } },
            { joined: false, usdRate: null }
        ),
        list(6, { usdRate: 41 }, { banned: true, usdRate: null })
    ];

    test('no filter shows every list, in its order', () => {
        expect(filtered(lists)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    test("a list's refresh: failed, never read, or read with no cards", () => {
        expect(filtered(lists, 'error')).toEqual([2, 3]);
        expect(filtered(lists, 'unread')).toEqual([3]);
        expect(filtered(lists, 'empty')).toEqual([4]);
        // one group: any of them
        expect(filtered(lists, 'unread', 'empty')).toEqual([3, 4]);
    });

    test('error kinds narrow the errors', () => {
        expect(filtered(lists, 'error', 'error-not-found')).toEqual([2]);
        expect(
            filtered(lists, 'error', 'error-not-found', 'error-unavailable')
        ).toEqual([2, 3]);
        expect(filtered(lists, 'error', 'error-too-large')).toEqual([]);
    });

    test('source, origin and the seller', () => {
        expect(filtered(lists, 'manabox', 'mtggoldfish')).toEqual([2, 4]);
        expect(filtered(lists, 'chat')).toEqual([5]);
        expect(filtered(lists, 'owner-added')).toEqual([1, 2, 3, 4, 6]);
        expect(filtered(lists, 'not-joined')).toEqual([5]);
        expect(filtered(lists, 'banned')).toEqual([6]);
        // the list's own rate counts over its seller's missing one
        expect(filtered(lists, 'no-rate')).toEqual([5]);
    });

    test('groups narrow each other', () => {
        expect(filtered(lists, 'error', 'manabox')).toEqual([2]);
        expect(filtered(lists, 'error', 'moxfield')).toEqual([3]);
        expect(filtered(lists, 'owner-added', 'banned')).toEqual([6]);
    });
});

describe('toggleFilter', () => {
    test('puts a filter on and takes it off, leaving the original alone', () => {
        const before = new Set<ListFilter>(['chat']);
        const after = toggleFilter(before, 'banned');
        expect([...after]).toEqual(['chat', 'banned']);
        expect([...before]).toEqual(['chat']);
        expect([...toggleFilter(after, 'chat')]).toEqual(['banned']);
    });

    test('"error" off takes its kinds with it', () => {
        const on = new Set<ListFilter>(['error', 'error-not-found', 'manabox']);
        expect([...toggleFilter(on, 'error')]).toEqual(['manabox']);
        expect([...toggleFilter(on, 'error-not-found')]).toEqual([
            'error',
            'manabox'
        ]);
    });
});

describe('sortLists', () => {
    const lists = [
        list(1, { fetchedAt: 500, cardCount: 5 }, { username: 'zed' }),
        list(2, { fetchedAt: null, cardCount: 0 }, { username: 'Bob' }),
        list(3, { fetchedAt: 100, cardCount: 50 }, { username: 'anna' })
    ];

    test('oldest keeps the order given, and copies it', () => {
        const sorted = sortLists(lists, 'oldest');
        expect(ids(sorted)).toEqual([1, 2, 3]);
        expect(sorted).not.toBe(lists);
    });

    test('newest, stale (never read first), largest and by seller', () => {
        expect(ids(sortLists(lists, 'newest'))).toEqual([3, 2, 1]);
        expect(ids(sortLists(lists, 'stale'))).toEqual([2, 3, 1]);
        expect(ids(sortLists(lists, 'largest'))).toEqual([3, 1, 2]);
        expect(ids(sortLists(lists, 'seller'))).toEqual([3, 2, 1]);
        expect(ids(lists)).toEqual([1, 2, 3]);
        // a seller without a username sorts by their name (ADR 0024)
        const nameless = list(4, {}, { username: null, displayName: 'Carl' });
        expect(ids(sortLists([...lists, nameless], 'seller'))).toEqual([
            3, 2, 4, 1
        ]);
    });
});

describe('the view in the address', () => {
    test('reads filters and sort, dropping what it does not know', () => {
        const { filters, sort } = viewFromUrl(
            '?tab=approved&f=error,error-not-found,nope,manabox&sort=stale'
        );
        expect([...filters]).toEqual(['error', 'error-not-found', 'manabox']);
        expect(sort).toBe('stale');
        expect(viewFromUrl('?sort=up').sort).toBe('oldest');
        expect([...viewFromUrl('').filters]).toEqual([]);
    });

    test('error kinds count only under "error"', () => {
        expect([...viewFromUrl('?f=error-not-found,chat').filters]).toEqual([
            'chat'
        ]);
    });

    test("writes them in the groups' order, and nothing for the defaults", () => {
        expect(
            viewParams(new Set<ListFilter>(['banned', 'error']), 'largest')
        ).toEqual({ f: 'error,banned', sort: 'largest' });
        expect(viewParams(new Set(), 'oldest')).toEqual({
            f: null,
            sort: null
        });
    });
});
