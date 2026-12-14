import {
    STATS_PERIODS,
    STATS_ROWS,
    type SearchStats,
    type StatsPeriod
} from '@/shared/stats';
import type { StatsStore } from '@/server/stats/stats-store';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { error, noStore } from '@/server/http/json-route';

const DAY_MS = 24 * 60 * 60_000;

// GET /api/admin/stats?days=… → SearchStats: the most searched cards and the ones no shop had, over the last 30 days
// by default (STATS_PERIODS). Needs a moderator's session.
export function statsHandlers(
    stats: StatsStore,
    auth: SessionAuth,
    now = () => Date.now()
) {
    const signedIn = sessionGuard(auth);
    return {
        stats: signedIn((_user, req) => {
            const param = new URL(req.url).searchParams.get('days');
            const days = (
                param === null ? STATS_PERIODS[0] : Number(param)
            ) as StatsPeriod;
            if (!STATS_PERIODS.includes(days))
                return error('Unknown period', 400);
            const since = now() - days * DAY_MS;
            const body: SearchStats = {
                days,
                ...stats.totals(since),
                popular: stats.popular(since, STATS_ROWS),
                unstocked: stats.unstocked(since, STATS_ROWS),
                daily: stats.daily(days, now())
            };
            return Response.json(body, { headers: noStore });
        }, true)
    };
}
