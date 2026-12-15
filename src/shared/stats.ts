// The moderators' search statistics (GET /api/admin/stats): types and limits. Shared between server and frontend —
// keep free of server-only imports.

// The periods a moderator can pick, in days; the first is the default
export const STATS_PERIODS = [30, 7, 90, 365] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];
// rows in each table on the tab; its Excel download has them all (GET /api/admin/stats/:table)
export const STATS_ROWS = 50;

// The tab's card tables
export const STATS_TABLES = ['popular', 'trending', 'unstocked'] as const;
export type StatsTable = (typeof STATS_TABLES)[number];

// A card searched in the period. A visitor's searches for one card count once a day (ADR 0016). The stock figures
// are from its latest search.
export type CardStat = {
    card: string;
    searches: number;
    clicks: number; // offers opened from its results in the period
    lastAt: number; // ms since the epoch
    shops: number; // shops with an exact fixed-price offer
    traders: boolean; // traders' lists had it
    failed: boolean; // some shops failed, so the count may be short
    minPrice: number | null; // UAH, the cheapest exact fixed price
    previous?: number; // trending only: its searches in the period before
};

// One Kyiv calendar day's activity
export type DayStat = {
    day: string; // YYYY-MM-DD
    searches: number;
    clicks: number;
};

export type SearchStats = {
    days: StatsPeriod;
    searches: number;
    cards: number; // distinct
    clicks: number;
    popular: CardStat[];
    // cards searched more than in the period as long before it, the most added searches first (at least 2 now)
    trending: CardStat[];
    // what trending compares with: the earlier period from `from` (ms), `complete` when saved searches reach back
    // to its start; null when none do, and trending is empty
    previous: { from: number; complete: boolean } | null;
    // cards no shop had in any search of the period, most searched first
    unstocked: CardStat[];
    // every day of the period, oldest first, the last one today (so far)
    daily: DayStat[];
    // how many rows each table has in full; the tables above hold the first STATS_ROWS
    counts: Record<StatsTable, number>;
};

// GET /api/admin/stats/:table?days=…: all of a table's rows, in the tab's order
export type StatsRows = { rows: CardStat[] };
