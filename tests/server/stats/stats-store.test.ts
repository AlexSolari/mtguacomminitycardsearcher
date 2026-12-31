import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import type {
    CardResult,
    OfferClick,
    SearchResult
} from '@/shared/search-result';
import { KEEP_DAYS, StatsStore, summarize } from '@/server/stats/stats-store';
import { TREND_CARDS, type TrendMeasure } from '@/shared/stats';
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

    test("leaves out another card with the searched one's name on a face", () => {
        expect(
            summarize({
                ...found('Demonic Tutor', [
                    offer({ name: 'Demonic Tutor', price: 1500 }),
                    offer({
                        shop: 'gin',
                        name: 'Emeritus of Woe // Demonic Tutor',
                        price: 60
                    })
                ]),
                fullName: 'Demonic Tutor'
            })
        ).toMatchObject({ shops: 1, minPrice: 1500 });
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

    test('a card is named as Scryfall writes it, however it was typed; an unplaced name stays', () => {
        stats.recordSearch(
            'a',
            { ...found('!!!SOL RING???'), fullName: 'Sol Ring' },
            true
        );
        stats.recordSearch('a', found('sol rnig qq'), false);
        expect(rows()).toMatchObject([
            { name: 'Sol Ring', name_key: 'sol ring', typed: null },
            { name: 'sol rnig qq' }
        ]);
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

    test("trend is every card in some Kyiv day's top by searches or by clicks, with both on every day", () => {
        const search = (at: number, visitor: string, card: string) => {
            now = at;
            stats.recordSearch(visitor, found(card), card !== 'Sol Rnig');
        };
        const today = Date.UTC(2026, 11, 14, 8);
        const since = today - 3 * DAY;
        expect(stats.trend(3, 2, today)).toEqual([]);

        // the 12th: three cards tied at one search each
        search(Date.UTC(2026, 11, 12, 10), 'a', 'Daze');
        search(Date.UTC(2026, 11, 12, 10), 'b', 'Opt');
        search(Date.UTC(2026, 11, 12, 10), 'c', 'Lightning Bolt');
        // the 13th
        search(Date.UTC(2026, 11, 13, 10), 'a', 'Sol Ring');
        search(Date.UTC(2026, 11, 13, 10), 'b', 'Sol Ring');
        search(Date.UTC(2026, 11, 13, 10), 'a', 'Opt');
        search(Date.UTC(2026, 11, 13, 10), 'a', 'Sol Rnig'); // not a card
        // the 14th in Kyiv
        search(Date.UTC(2026, 11, 13, 22, 30), 'c', 'Sol Ring');
        search(Date.UTC(2026, 11, 14, 7), 'd', 'Sol Ring');
        search(Date.UTC(2026, 11, 14, 7), 'b', 'Daze');
        // before the first day: on no day, so in no day's top
        search(Date.UTC(2026, 11, 11, 12), 'z', 'Daze');
        search(Date.UTC(2026, 11, 11, 12), 'z', 'Counterspell');
        const click = (at: number, card: string) => {
            now = at;
            stats.recordClick({ ...CLICK, card });
        };
        click(Date.UTC(2026, 11, 14, 7), 'Sol Ring');
        click(Date.UTC(2026, 11, 14, 7), 'SOL RING'); // the same card, named as its searches wrote it
        click(Date.UTC(2026, 11, 12, 10), 'Daze');
        click(Date.UTC(2026, 11, 11, 12), 'Daze'); // before the first day
        click(Date.UTC(2026, 11, 13, 10), 'Opt');
        // never searched, so named as clicked
        click(Date.UTC(2026, 11, 13, 10), 'Ancestral Recall');

        // the most searched first, then the most clicked, then by name; Lightning Bolt ties for the 12th's top 2
        // but loses, and Daze takes the tie from Opt by name
        const sol = {
            card: 'Sol Ring',
            searches: [0, 2, 2],
            clicks: [0, 0, 2]
        };
        const daze = { card: 'Daze', searches: [1, 0, 1], clicks: [1, 0, 0] };
        const opt = { card: 'Opt', searches: [1, 1, 0], clicks: [0, 1, 0] };
        const recall = {
            card: 'Ancestral Recall',
            searches: [0, 0, 0],
            clicks: [0, 1, 0],
            top: ['clicks'] as TrendMeasure[]
        };
        const both: TrendMeasure[] = ['searches', 'clicks'];
        expect(stats.trend(3, 2, today)).toEqual([
            { ...sol, top: both },
            { ...daze, top: both },
            { ...opt, top: both },
            recall
        ]);
        // one a day: Daze takes the 12th by searches, and Opt the 13th's clicks from Ancestral Recall
        expect(stats.trend(3, 1, today)).toEqual([
            { ...sol, top: both },
            { ...daze, top: both },
            { ...opt, top: ['clicks'] as TrendMeasure[] }
        ]);
        // by default, each day's TREND_CARDS to the store's clock
        now = today;
        expect(stats.trend(3).map((t) => t.card)).toEqual([
            'Sol Ring',
            'Daze',
            'Opt',
            'Lightning Bolt',
            'Ancestral Recall'
        ]);
        expect(TREND_CARDS).toBe(10);
        expect(stats.counts(since)).toEqual({ popular: 5, unstocked: 5 });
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
