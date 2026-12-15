import {
    STATS_PERIODS,
    STATS_ROWS,
    STATS_TABLES,
    type SearchStats,
    type StatsPeriod,
    type StatsRows,
    type StatsTable
} from '@/shared/stats';
import type { StatsStore } from '@/server/stats/stats-store';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { error, noStore } from '@/server/http/json-route';

const DAY_MS = 24 * 60 * 60_000;

// GET /api/admin/stats?days=… → SearchStats: the most searched cards and the ones no shop had, over the last 30 days
// by default (STATS_PERIODS), each table cut to STATS_ROWS. GET /api/admin/stats/:table?days=… → StatsRows: all of
// one table's rows, for its Excel download. Both need a moderator's session.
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
        const since = now() - days * DAY_MS;
        // trending compares with the span as long before it, as far as the saved searches go back
        const previousSince = since - days * DAY_MS;
        const first = stats.firstSearchAt();
        const previous =
            first === null || first >= since
                ? null
                : {
                      from: Math.max(first, previousSince),
                      complete: first <= previousSince
                  };
        return { days, since, previousSince, previous };
    };

    return {
        stats: signedIn((_user, req) => {
            const p = period(req);
            if (!p) return error('Unknown period', 400);
            const { days, since, previousSince, previous } = p;
            const body: SearchStats = {
                days,
                ...stats.totals(since),
                popular: stats.popular(since, STATS_ROWS),
                trending: previous
                    ? stats.trending(since, previousSince, STATS_ROWS)
                    : [],
                previous,
                unstocked: stats.unstocked(since, STATS_ROWS),
                daily: stats.daily(days, now()),
                counts: stats.counts(since, previous ? previousSince : null)
            };
            return Response.json(body, { headers: noStore });
        }, true),

        rows: signedIn((_user, req, table: string) => {
            if (!STATS_TABLES.includes(table as StatsTable))
                return error('Unknown table', 404);
            const p = period(req);
            if (!p) return error('Unknown period', 400);
            const { since, previousSince, previous } = p;
            const rows =
                table === 'popular'
                    ? stats.popular(since)
                    : table === 'unstocked'
                      ? stats.unstocked(since)
                      : previous
                        ? stats.trending(since, previousSince)
                        : [];
            const body: StatsRows = { rows };
            return Response.json(body, { headers: noStore });
        }, true)
    };
}
