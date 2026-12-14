import { beforeEach, describe, expect, test } from 'bun:test';
import type { SearchStats } from '@/shared/stats';
import { UserStore, type User } from '@/server/auth/user-store';
import { StatsStore } from '@/server/stats/stats-store';
import { statsHandlers } from '@/server/stats/stats-route';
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
    let at: number;
    beforeEach(() => {
        const db = openTestDatabase();
        users = new UserStore(db);
        ({ alice, mod } = seedUsers(users));
        at = NOW;
        stats = new StatsStore(db, () => at);
        routes = statsHandlers(
            stats,
            xUserAuth(users, (u) => u.id === mod.id),
            () => NOW
        );
    });

    const get = (query = '', user: User | null = mod) =>
        routes.stats(request(`/api/admin/stats${query}`, user));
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
            unstocked: [{ card: 'Daze', searches: 2 }]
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

    test('trending compares with the period as long before, as far back as searches were saved', async () => {
        const search = (daysAgo: number, visitor: string, card = 'Daze') => {
            at = NOW - daysAgo * DAY;
            stats.recordSearch(visitor, result(card), true);
        };
        // nothing before the last 7 days: nothing to compare with
        search(1, 'a');
        search(2, 'b');
        let week = (await (await get('?days=7')).json()) as SearchStats;
        expect(week.previous).toBeNull();
        expect(week.trending).toEqual([]);

        // a search 10 days ago: the earlier week is covered from then on
        search(10, 'c', 'Opt');
        week = (await (await get('?days=7')).json()) as SearchStats;
        expect(week.previous).toEqual({
            from: NOW - 10 * DAY,
            complete: false
        });
        expect(
            week.trending.map((c) => [c.card, c.searches, c.previous])
        ).toEqual([['Daze', 2, 0]]);

        // one 14 days ago or more reaches its start
        search(15, 'd', 'Opt');
        week = (await (await get('?days=7')).json()) as SearchStats;
        expect(week.previous).toEqual({ from: NOW - 14 * DAY, complete: true });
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

    test('only moderators', async () => {
        expect((await get('', null)).status).toBe(401);
        expect((await get('', alice)).status).toBe(403);
    });
});
