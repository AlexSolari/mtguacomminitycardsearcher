import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import {
    STATS_ROWS,
    TREND_CARDS,
    type SearchStats,
    type StatsRows
} from '@/shared/stats';
import { UserStore, type User } from '@/server/auth/user-store';
import { StatsStore } from '@/server/stats/stats-store';
import { STATS_CACHE_MS, statsHandlers } from '@/server/stats/stats-route';
import { request, seedUsers, xUserAuth } from '../route-requests';
import { openTestDatabase } from '../test-database';

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 11, 13, 12);

describe('statsHandlers', () => {
    let stats: StatsStore;
    let routes: ReturnType<typeof statsHandlers>;
    let alice: User;
    let mod: User;
    let users: UserStore;
    let at: number; // when the rows are saved
    let clock: number; // the routes'
    beforeEach(() => {
        const db = openTestDatabase();
        users = new UserStore(db);
        ({ alice, mod } = seedUsers(users));
        at = clock = NOW;
        stats = new StatsStore(db, () => at);
        routes = statsHandlers(
            stats,
            xUserAuth(users, (u) => u.id === mod.id),
            () => clock
        );
    });

    const get = (query = '', user: User | null = mod) =>
        routes.stats(request(`/api/stats${query}`, user));
    const result = (card: string) => ({ card, links: [], errors: [] });

    test('the last 30 days by default: totals, the most searched cards and the ones no shop had', async () => {
        at = NOW - 40 * DAY;
        stats.recordSearch('a', result('Opt'), true);
        at = NOW - DAY;
        stats.recordSearch('a', result('Daze'), true);
        stats.recordSearch('b', result('Daze'), true);
        stats.recordClick({
            shop: 'carton',
            card: 'Daze',
            group: 'exact',
            view: 'grid',
            best: false,
            price: 10
        });
        const res = await get();
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const body = (await res.json()) as SearchStats;
        expect(body).toMatchObject({
            days: 30,
            searches: 2,
            cards: 1,
            clicks: 1,
            popular: [{ card: 'Daze', searches: 2 }],
            unstocked: [{ card: 'Daze', searches: 2 }],
            counts: { popular: 1, unstocked: 1 }
        });

        // a day per Kyiv day of the period, ending today: NOW is 14:00 in Kyiv
        expect(body.daily).toHaveLength(30);
        expect(body.daily.at(-1)).toEqual({
            day: '2026-12-13',
            searches: 0,
            clicks: 0
        });
        expect(body.daily.at(-2)).toEqual({
            day: '2026-12-12',
            searches: 2,
            clicks: 1
        });

        const year = (await (await get('?days=365')).json()) as SearchStats;
        expect(year.popular.map((c) => c.card)).toEqual(['Daze', 'Opt']);
        expect(year.daily).toHaveLength(365);
    });

    test("the trend is each day's TREND_CARDS most searched cards, by day like the daily counts", async () => {
        const week = async () =>
            (await (await get('?days=7')).json()) as SearchStats;
        expect((await week()).trend).toEqual([]);

        at = NOW - DAY;
        stats.recordSearch('a', result('Daze'), true);
        stats.recordSearch('b', result('Daze'), true);
        at = NOW;
        stats.recordSearch('a', result('Opt'), true);
        clock += STATS_CACHE_MS;
        let body = await week();
        expect(body.daily.map((d) => d.day)).toEqual([
            '2026-12-07',
            '2026-12-08',
            '2026-12-09',
            '2026-12-10',
            '2026-12-11',
            '2026-12-12',
            '2026-12-13'
        ]);
        expect(body.trend).toEqual([
            {
                card: 'Daze',
                searches: [0, 0, 0, 0, 0, 2, 0],
                clicks: [0, 0, 0, 0, 0, 0, 0],
                top: ['searches']
            },
            {
                card: 'Opt',
                searches: [0, 0, 0, 0, 0, 0, 1],
                clicks: [0, 0, 0, 0, 0, 0, 0],
                top: ['searches']
            }
        ]);

        // today has one card too many: Opt loses the tie by name, and yesterday keeps Daze
        const cards = Array.from(
            { length: TREND_CARDS },
            (_, i) => `Card ${i}`
        );
        for (const card of cards) stats.recordSearch('a', result(card), true);
        clock += STATS_CACHE_MS;
        body = await week();
        expect(body.trend.map((t) => t.card)).toEqual(['Daze', ...cards]);
    });

    test('a table holds the top STATS_ROWS cards, with its full count; /:table gives them all', async () => {
        at = NOW - DAY;
        for (let i = 0; i <= STATS_ROWS; i++)
            stats.recordSearch('a', result(`Card ${i}`), true);
        const body = (await (await get()).json()) as SearchStats;
        expect(body.popular).toHaveLength(STATS_ROWS);
        expect(body.unstocked).toHaveLength(STATS_ROWS);
        expect(body.counts).toEqual({
            popular: STATS_ROWS + 1,
            unstocked: STATS_ROWS + 1
        });

        const rows = async (
            table: string,
            query = '',
            user: User | null = mod
        ) => routes.rows(request(`/api/stats/${table}${query}`, user), table);
        for (const table of ['popular', 'unstocked']) {
            const res = await rows(table, '?days=7');
            expect(res.status).toBe(200);
            expect(res.headers.get('cache-control')).toBe('no-store');
            expect(((await res.json()) as StatsRows).rows).toHaveLength(
                STATS_ROWS + 1
            );
        }
        // the trend has no table of its own
        expect((await rows('trending')).status).toBe(404);
        expect((await rows('other')).status).toBe(404);
        expect((await rows('popular', '?days=3')).status).toBe(400);
        expect((await rows('popular', '', null)).status).toBe(401);
        expect((await rows('popular', '', alice)).status).toBe(200);
    });

    test('a period is worked out once in STATS_CACHE_MS, for the page and its downloads', async () => {
        const tables = spyOn(stats, 'tables');
        const cards = async (query: string) =>
            ((await (await get(query)).json()) as SearchStats).cards;
        const rows = async () => {
            const req = request('/api/stats/popular?days=7', alice);
            const res = await routes.rows(req, 'popular');
            return ((await res.json()) as StatsRows).rows.length;
        };
        stats.recordSearch('a', result('Daze'), true);
        expect(await cards('?days=7')).toBe(1);
        expect(tables).toHaveBeenCalledTimes(1);

        stats.recordSearch('a', result('Opt'), true);
        clock += STATS_CACHE_MS - 1;
        expect([await cards('?days=7'), await rows()]).toEqual([1, 1]);
        expect(tables).toHaveBeenCalledTimes(1);
        // another period is another answer
        expect(await cards('?days=30')).toBe(2);
        expect(tables).toHaveBeenCalledTimes(2);

        clock += 1;
        expect([await rows(), await cards('?days=7')]).toEqual([2, 2]);
        expect(tables).toHaveBeenCalledTimes(3);
    });

    test('a period it does not offer is a 400', async () => {
        expect((await get('?days=3')).status).toBe(400);
        expect((await get('?days=abc')).status).toBe(400);
    });

    test('by default, the period ends now', async () => {
        at = Date.now() - DAY;
        stats.recordSearch('a', result('Daze'), true);
        routes = statsHandlers(
            stats,
            xUserAuth(users, (u) => u.id === mod.id)
        );
        const body = (await (await get('?days=7')).json()) as SearchStats;
        expect(body.searches).toBe(1);
    });

    test('any signed-in user, not only moderators', async () => {
        expect((await get('', null)).status).toBe(401);
        expect((await get('', alice)).status).toBe(200);
    });
});
