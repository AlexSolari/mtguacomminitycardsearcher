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
import type { CardTables, StatsStore } from '@/server/stats/stats-store';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { error, noStore } from '@/server/http/json-route';

const DAY_MS = 24 * 60 * 60_000;
// How long a period's statistics are kept. SQLite's queries hold up the whole server while they run, a year's the
// longest, and every signed-in user can ask for them (ADR 0018).
export const STATS_CACHE_MS = 5 * 60_000;

// GET /api/stats?days=… → SearchStats: the most searched cards, the top ones' searches day by day, and the ones no
// shop had, over the last 30 days by default (STATS_PERIODS), each table cut to STATS_ROWS. GET /api/stats/:table?days=… →
// StatsRows: all of one table's rows, for its Excel download. Both need a session, any user's: the rows say what was
// searched, never who (ADR 0016, ADR 0018). Each period's answers are up to STATS_CACHE_MS old.
export function statsHandlers(
    stats: StatsStore,
    auth: SessionAuth,
    now = () => Date.now()
) {
    const signedIn = sessionGuard(auth);

    // each period's page, as it's sent, with its tables in full
    const cache = new Map<
        StatsPeriod,
        { at: number; page: string; tables: CardTables }
    >();

    const statsOf = (days: StatsPeriod) => {
        const at = now();
        const kept = cache.get(days);
        if (kept && at - kept.at < STATS_CACHE_MS) return kept;
        const since = at - days * DAY_MS;
        const tables = stats.tables(since);
        const page: SearchStats = {
            days,
            ...stats.totals(since),
            popular: tables.popular.slice(0, STATS_ROWS),
            trend: stats.trend(days, TREND_CARDS, at),
            unstocked: tables.unstocked.slice(0, STATS_ROWS),
            daily: stats.daily(days, at),
            counts: {
                popular: tables.popular.length,
                unstocked: tables.unstocked.length
            }
        };
        const fresh = { at, page: JSON.stringify(page), tables };
        cache.set(days, fresh);
        return fresh;
    };

    // The period `?days=` asks for; null for one it doesn't offer
    const period = (req: Request) => {
        const param = new URL(req.url).searchParams.get('days');
        const days = (
            param === null ? STATS_PERIODS[0] : Number(param)
        ) as StatsPeriod;
        return STATS_PERIODS.includes(days) ? days : null;
    };

    return {
        stats: signedIn((_user, req) => {
            const days = period(req);
            if (!days) return error('Unknown period', 400);
            return new Response(statsOf(days).page, {
                headers: { ...noStore, 'Content-Type': 'application/json' }
            });
        }),

        rows: signedIn((_user, req, table: string) => {
            if (!STATS_TABLES.includes(table as StatsTable))
                return error('Unknown table', 404);
            const days = period(req);
            if (!days) return error('Unknown period', 400);
            const body: StatsRows = {
                rows: statsOf(days).tables[table as StatsTable]
            };
            return Response.json(body, { headers: noStore });
        })
    };
}
