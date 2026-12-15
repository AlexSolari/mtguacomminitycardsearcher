import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import type {
    CardResult,
    OfferClick,
    SearchResult
} from '@/shared/search-result';
import {
    KEEP_DAYS,
    MIN_TRENDING_SEARCHES,
    StatsStore,
    summarize
} from '@/server/stats/stats-store';
import { openTestDatabase } from '../test-database';

const DAY = 24 * 60 * 60_000;
// noon UTC, so a few hours either way stay on the same day
const NOON = Date.UTC(2026, 11, 13, 12);

const offer = (o: Partial<CardResult> = {}): CardResult => ({
    shop: 'carton',
    name: 'Sol Ring',
    url: 'https://shop.example/sol-ring',
    image: null,
    price: 100,
    ...o
});
const found = (card: string, links: CardResult[] = []): SearchResult => ({
    card,
    links,
    errors: []
});
const CLICK: OfferClick = {
    shop: 'carton',
    card: 'Sol Ring',
    group: 'exact',
    view: 'grid',
    best: true,
    price: 120
};

describe('summarize', () => {
    test('counts shops with an exact fixed-price offer, and the cheapest of them', () => {
        expect(
            summarize(
                found('Sol Ring', [
                    offer({ price: 150 }),
                    offer({ price: 90 }),
                    offer({ shop: 'citadel', price: null }),
                    // none of these count
                    offer({ shop: 'nerdik', name: 'Sol Ring Art Series' }),
                    offer({ shop: 'gin', name: 'Sol Talisman', price: 10 }),
                    offer({
                        shop: 'paytowin',
                        price: 5,
                        auction: {
                            currentBid: 5,
                            startingPrice: 5,
                            buyNow: null,
                            endsAt: '2026-12-14T00:00:00Z',
                            bids: 1
                        }
                    }),
                    offer({ shop: 'traders', price: null, usdPrice: 1 })
                ])
            )
        ).toEqual({ shops: 2, traders: 1, failed: 0, minPrice: 90 });
    });

    test('counts each failed shop once', () => {
        expect(
            summarize({
                card: 'Sol Ring',
                links: [],
                errors: [
                    { shop: 'carton', message: 'HTTP 503' },
                    { shop: 'carton', message: 'timeout' },
                    { shop: 'gin', message: 'timeout' }
                ]
            })
        ).toEqual({ shops: 0, traders: 0, failed: 2, minPrice: null });
    });
});

describe('StatsStore', () => {
    let db: Database;
    let now: number;
    let stats: StatsStore;
    beforeEach(() => {
        db = openTestDatabase();
        now = NOON;
        stats = new StatsStore(db, () => now);
    });

    const rows = () =>
        db.query('SELECT * FROM searches ORDER BY id').all() as Record<
            string,
            unknown
        >[];

    test('saves what was searched and found, and nothing about who', () => {
        stats.recordSearch(
            'visitor1',
            { ...found('Sol Ring', [offer()]), typed: 'sol rnig' },
            true
        );
        expect(rows()).toEqual([
            {
                id: 1,
                at: NOON,
                name: 'Sol Ring',
                name_key: 'sol ring',
                typed: 'sol rnig',
                known: 1,
                shops: 1,
                traders: 0,
                failed: 0,
                min_price: 100
            }
        ]);
        expect(JSON.stringify(rows())).not.toContain('visitor1');
    });

    test("counts a visitor's searches for a card once a day", () => {
        expect(stats.recordSearch('a', found('Sol Ring'), true)).toBe(true);
        expect(stats.recordSearch('a', found('sol ring'), true)).toBe(false);
        expect(stats.recordSearch('b', found('Sol Ring'), true)).toBe(true);
        expect(stats.recordSearch('a', found('Daze'), true)).toBe(true);
        // visitor ids start over at midnight UTC, and so does the count
        now += DAY;
        expect(stats.recordSearch('a', found('Sol Ring'), true)).toBe(true);
        expect(rows()).toHaveLength(4);
    });

    test('saves clicks', () => {
        stats.recordClick(CLICK);
        stats.recordClick({ ...CLICK, group: 'manual', price: null });
        expect(db.query('SELECT * FROM clicks ORDER BY id').all()).toEqual([
            {
                id: 1,
                at: NOON,
                shop: 'carton',
                card: 'Sol Ring',
                name_key: 'sol ring',
                offer_group: 'exact',
                view: 'grid',
                best: 1,
                price: 120
            },
            {
                id: 2,
                at: NOON,
                shop: 'carton',
                card: 'Sol Ring',
                name_key: 'sol ring',
                offer_group: 'manual',
                view: 'grid',
                best: 1,
                price: null
            }
        ]);
    });

    test('ranks cards by searches, with their latest search’s stock', () => {
        now = NOON - 2 * DAY;
        stats.recordSearch('a', found('Sol Ring'), true);
        stats.recordSearch('a', found('Daze'), true);
        now = NOON - DAY;
        stats.recordSearch('a', found('Sol Ring', [offer()]), true);
        stats.recordSearch('b', found('Opt'), true);
        now = NOON;
        stats.recordSearch('b', found('Sol Ring', [offer()]), true);
        // a name nothing could place is left out
        stats.recordSearch('b', found('Sol Rnig Qq'), false);

        expect(stats.popular(0, 10)).toEqual([
            {
                card: 'Sol Ring',
                searches: 3,
                clicks: 0,
                lastAt: NOON,
                shops: 1,
                traders: false,
                failed: false,
                minPrice: 100
            },
            {
                card: 'Opt',
                searches: 1,
                clicks: 0,
                lastAt: NOON - DAY,
                shops: 0,
                traders: false,
                failed: false,
                minPrice: null
            },
            {
                card: 'Daze',
                searches: 1,
                clicks: 0,
                lastAt: NOON - 2 * DAY,
                shops: 0,
                traders: false,
                failed: false,
                minPrice: null
            }
        ]);
        expect(stats.popular(0, 1).map((c) => c.card)).toEqual(['Sol Ring']);
        // without a limit, every card
        expect(stats.popular(0)).toHaveLength(3);
        // only searches since the given time count
        expect(stats.popular(NOON - DAY, 10)).toMatchObject([
            { card: 'Sol Ring', searches: 2 },
            { card: 'Opt', searches: 1 }
        ]);
        expect(stats.totals(0)).toEqual({ searches: 5, cards: 3, clicks: 0 });
    });

    test("counts each card's clicks in the period, however its name is written", () => {
        now = NOON - 2 * DAY;
        stats.recordSearch('a', found('Sol Ring'), true);
        stats.recordClick(CLICK);
        now = NOON;
        stats.recordSearch('b', found('Sol Ring'), true);
        stats.recordSearch('b', found('Daze'), true);
        stats.recordClick({ ...CLICK, card: 'sol ring' });
        stats.recordClick({ ...CLICK, card: 'Opt' });
        expect(
            stats.popular(0, 10).map(({ card, clicks }) => ({ card, clicks }))
        ).toEqual([
            { card: 'Sol Ring', clicks: 2 },
            { card: 'Daze', clicks: 0 }
        ]);
        // only the period's clicks
        expect(
            stats.popular(NOON - DAY, 10).find((c) => c.card === 'Sol Ring')!
                .clicks
        ).toBe(1);
    });

    test('cards nobody stocks are those no shop had in any search of the period', () => {
        now = NOON - DAY;
        stats.recordSearch('a', found('Sol Ring', [offer()]), true);
        stats.recordSearch('a', found('Daze'), true);
        now = NOON;
        // Sol Ring's gone now, but a shop had it in the period
        stats.recordSearch('b', found('Sol Ring'), true);
        stats.recordSearch(
            'b',
            {
                card: 'Daze',
                links: [offer({ shop: 'traders', name: 'Daze', price: null })],
                errors: [{ shop: 'gin', message: 'timeout' }]
            },
            true
        );
        expect(stats.unstocked(0, 10)).toEqual([
            {
                card: 'Daze',
                searches: 2,
                clicks: 0,
                lastAt: NOON,
                shops: 0,
                traders: true,
                failed: true,
                minPrice: null
            }
        ]);
        // ties: the latest search first
        expect(stats.unstocked(NOON, 10).map((c) => c.card)).toEqual([
            'Daze',
            'Sol Ring'
        ]);
    });

    test('daily counts searches of placed names and clicks on each Kyiv day of the period, zeros included', () => {
        const search = (at: number, visitor: string, known = true) => {
            now = at;
            stats.recordSearch(visitor, found('Sol Ring'), known);
        };
        // 2026-12-13 22:30 UTC is already the 14th in Kyiv (UTC+2), today
        search(Date.UTC(2026, 11, 13, 22, 30), 'a');
        // 21:59 UTC is still the 13th
        search(Date.UTC(2026, 11, 13, 21, 59), 'b');
        search(Date.UTC(2026, 11, 13, 10), 'c');
        search(Date.UTC(2026, 11, 13, 10), 'd', false);
        now = Date.UTC(2026, 11, 13, 12);
        stats.recordClick(CLICK);
        // two days before the first day, outside the period
        search(Date.UTC(2026, 11, 9, 12), 'e');

        const today = Date.UTC(2026, 11, 14, 8);
        expect(stats.daily(3, today)).toEqual([
            { day: '2026-12-12', searches: 0, clicks: 0 },
            { day: '2026-12-13', searches: 2, clicks: 1 },
            { day: '2026-12-14', searches: 1, clicks: 0 }
        ]);
        expect(stats.daily(7, today)).toHaveLength(7);
        expect(stats.daily(7, today)[2]).toEqual({
            day: '2026-12-10',
            searches: 0,
            clicks: 0
        });
        // by default it ends at the store's clock
        now = today;
        expect(stats.daily(1)).toEqual([
            { day: '2026-12-14', searches: 1, clicks: 0 }
        ]);
    });

    test('daily follows Kyiv through daylight saving', () => {
        // summer, UTC+3: 21:30 UTC on 1 July is 00:30 on the 2nd
        now = Date.UTC(2026, 6, 1, 21, 30);
        stats.recordSearch('a', found('Sol Ring'), true);
        now = Date.UTC(2026, 6, 1, 20, 30);
        stats.recordSearch('b', found('Sol Ring'), true);
        expect(stats.daily(2, Date.UTC(2026, 6, 2, 12))).toEqual([
            { day: '2026-07-01', searches: 1, clicks: 0 },
            { day: '2026-07-02', searches: 1, clicks: 0 }
        ]);
    });

    test('trending ranks cards by the searches they gained over the span before, at least two now', () => {
        // `count` searches of `card` by different visitors, `daysAgo` days before NOON
        const searches = (
            card: string,
            daysAgo: number,
            count: number,
            known = true
        ) => {
            now = NOON - daysAgo * DAY;
            for (let i = 0; i < count; i++)
                stats.recordSearch(
                    `${card}-${daysAgo}-${i}`,
                    found(card),
                    known
                );
        };
        // now: the last 7 days; before: the 7 before that
        searches('Sol Ring', 1, 6);
        searches('Sol Ring', 10, 2); // +4
        searches('Daze', 2, 5); // new: +5
        searches('Opt', 1, 3);
        searches('Opt', 9, 3); // flat
        searches('Brainstorm', 1, 2);
        searches('Brainstorm', 8, 4); // falling
        searches('Ponder', 1, 1); // new, but once
        searches('Lightning Bolt', 3, 3);
        searches('Lightning Bolt', 20, 9); // before the earlier span: new
        searches('Sol Rnig', 1, 9, false); // not a card

        now = NOON;
        stats.recordClick({ ...CLICK, card: 'Daze' });
        const since = NOON - 7 * DAY;
        const trending = stats.trending(since, since - 7 * DAY, 10);
        expect(trending.map((c) => [c.card, c.searches, c.previous])).toEqual([
            ['Daze', 5, 0],
            ['Sol Ring', 6, 2],
            ['Lightning Bolt', 3, 0]
        ]);
        expect(trending[0]).toMatchObject({ clicks: 1, traders: false });
        expect(MIN_TRENDING_SEARCHES).toBe(2);
        expect(stats.trending(since, since - 7 * DAY, 2)).toHaveLength(2);
        expect(stats.trending(since, since - 7 * DAY)).toHaveLength(3);
        // counts are of the whole tables, whatever the limit; no comparison, no trending
        expect(stats.counts(since, since - 7 * DAY)).toEqual({
            popular: 6,
            trending: 3,
            unstocked: 6
        });
        expect(stats.counts(since, null).trending).toBe(0);
        expect(stats.unstocked(since)).toHaveLength(6);
        // the popular list stays without `previous`
        expect(stats.popular(since, 1)[0]).not.toHaveProperty('previous');
    });

    test('firstSearchAt is the oldest saved search of a card, or null', () => {
        expect(stats.firstSearchAt()).toBeNull();
        now = NOON - 3 * DAY;
        stats.recordSearch('a', found('Sol Rnig'), false);
        expect(stats.firstSearchAt()).toBeNull();
        now = NOON - 2 * DAY;
        stats.recordSearch('a', found('Daze'), true);
        now = NOON;
        stats.recordSearch('b', found('Daze'), true);
        expect(stats.firstSearchAt()).toBe(NOON - 2 * DAY);
    });

    test('by default, rows are timed by the clock', () => {
        const before = Date.now();
        new StatsStore(db).recordSearch('a', found('Sol Ring'), true);
        expect(rows()[0]!.at as number).toBeGreaterThanOrEqual(before);
    });

    test(`deletes rows older than ${KEEP_DAYS} days, once a day`, () => {
        now = NOON - (KEEP_DAYS + 1) * DAY;
        stats.recordSearch('a', found('Sol Ring'), true);
        stats.recordClick(CLICK);
        now = NOON;
        stats.recordClick(CLICK);
        expect(rows()).toEqual([]);
        expect(stats.totals(0).clicks).toBe(1);
    });
});
