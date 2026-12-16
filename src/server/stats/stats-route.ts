import {
    STATS_PERIODS,
    STATS_ROWS,
    STATS_TABLES,
    TREND_CARDS,
    type SearchStats,
    type StatsPeriod,
    type StatsRows,
    type StatsTable
} from '@/shared/stats';
import type { StatsStore } from '@/server/stats/stats-store';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { error, noStore } from '@/server/http/json-route';

const DAY_MS = 24 * 60 * 60_000;

// GET /api/stats?days=… → SearchStats: the most searched cards, the top ones' searches day by day, and the ones no
// shop had, over the last 30 days by default (STATS_PERIODS), each table cut to STATS_ROWS. GET /api/stats/:table?days=… →
// StatsRows: all of one table's rows, for its Excel download. Both need a session, any user's: the rows say what was
// searched, never who (ADR 0016, ADR 0018).
export function statsHandlers(
    stats: StatsStore,
    auth: SessionAuth,
    now = () => Date.now()
) {
    const signedIn = sessionGuard(auth);

    // The period `?days=` asks for, from now; null for one it doesn't offer
    const period = (req: Request) => {
        const param = new URL(req.url).searchParams.get('days');
        const days = (
            param === null ? STATS_PERIODS[0] : Number(param)
        ) as StatsPeriod;
        if (!STATS_PERIODS.includes(days)) return null;
        return { days, since: now() - days * DAY_MS };
    };

    return {
        stats: signedIn((_user, req) => {
            const p = period(req);
            if (!p) return error('Unknown period', 400);
            const { days, since } = p;
            const body: SearchStats = {
                days,
                ...stats.totals(since),
                popular: stats.popular(since, STATS_ROWS),
                trend: stats.trend(since, days, TREND_CARDS, now()),
                unstocked: stats.unstocked(since, STATS_ROWS),
                daily: stats.daily(days, now()),
                counts: stats.counts(since)
            };
            return Response.json(body, { headers: noStore });
        }),

        rows: signedIn((_user, req, table: string) => {
            if (!STATS_TABLES.includes(table as StatsTable))
                return error('Unknown table', 404);
            const p = period(req);
            if (!p) return error('Unknown period', 400);
            const rows =
                table === 'popular'
                    ? stats.popular(p.since)
                    : stats.unstocked(p.since);
            const body: StatsRows = { rows };
            return Response.json(body, { headers: noStore });
        })
    };
}
