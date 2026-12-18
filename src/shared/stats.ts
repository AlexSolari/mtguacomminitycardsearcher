// The search statistics (/stats, GET /api/stats), for every signed-in user: types and limits. Shared between server and frontend —
// keep free of server-only imports.

// The periods one can pick, in days; the first is the default
export const STATS_PERIODS = [30, 7, 90, 365] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];
// rows in each table on the page; its Excel download has them all (GET /api/stats/:table)
export const STATS_ROWS = 50;

// The page's card tables
export const STATS_TABLES = ['popular', 'unstocked'] as const;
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
};

// How many cards make each day's top in the trend chart
export const TREND_CARDS = 10;

// What the trend chart shows of each card
export type TrendMeasure = 'searches' | 'clicks';
// A card's searches and the offers opened for it on each day of the period, oldest first, as `SearchStats.daily`
// counts them; `top`, the measures by which it made at least one day's top TREND_CARDS
export type CardTrend = {
    card: string;
    searches: number[];
    clicks: number[];
    top: TrendMeasure[];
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
    // every card in some day's top TREND_CARDS by searches or by clicks, the most searched in the period first, each
    // with its searches and clicks on each of `daily`'s days (ADR 0021)
    trend: CardTrend[];
    // cards no shop had in any search of the period, most searched first
    unstocked: CardStat[];
    // every day of the period, oldest first, the last one today (so far)
    daily: DayStat[];
    // how many rows each table has in full; the tables above hold the first STATS_ROWS
    counts: Record<StatsTable, number>;
};

// GET /api/stats/:table?days=…: all of a table's rows, in the page's order
export type StatsRows = { rows: CardStat[] };
