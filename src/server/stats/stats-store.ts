import type { Database } from 'bun:sqlite';
import {
    TREND_CARDS,
    type CardStat,
    type CardTrend,
    type DayStat,
    type StatsTable,
    type TrendMeasure
} from '@/shared/stats';
import type { OfferClick, SearchResult } from '@/shared/search-result';
import {
    isArtSeries,
    isExactMatch,
    normalize,
    properName
} from '@/shared/matching';
import { daysEnding, kyivDay } from '@/server/time/kyiv-time';

// Rows older than this are deleted (ADR 0016)
export const KEEP_DAYS = 365;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
// The day's (visitor, card) pairs already counted. A visitor id lasts a UTC day, so the set starts over with it; this
// cap only bounds the memory a script could make it take.
const MAX_SEEN = 200_000;

// What a finished search found, as a row keeps it.
export type SearchSummary = {
    shops: number;
    traders: number;
    failed: number;
    minPrice: number | null;
};

// Exact fixed-price offers, the ones that count toward best price (splitMatches' `exact` in src/lib/results.ts).
export function summarize(result: SearchResult): SearchSummary {
    const exact = result.links.filter(
        (l) =>
            l.shop !== 'traders' &&
            !l.auction &&
            !isArtSeries(l) &&
            isExactMatch(l.name, result.card, result.fullName)
    );
    const prices = exact.flatMap((l) => (l.price === null ? [] : [l.price]));
    return {
        shops: new Set(exact.map((l) => l.shop)).size,
        traders: result.links.filter((l) => l.shop === 'traders').length,
        failed: new Set(result.errors.map((e) => e.shop ?? '')).size,
        minPrice: prices.length > 0 ? Math.min(...prices) : null
    };
}

type CardStatRow = Omit<CardStat, 'traders' | 'failed'> & {
    traders: number;
    failed: number;
    stocked: number; // searches that found it in a shop
};

// The page's card tables, each in full, most searched first.
export type CardTables = Record<StatsTable, CardStat[]>;

// The cards searched since $since, each with its latest search's stock, most searched first. Rows are saved as they
// happen, so a card's highest id is its latest search, and in SQLite the columns beside a query's only max() come from
// its row. One pass over the period's searches and one over its clicks: as window functions with a count of clicks per
// card, this took a second on a big year (ADR 0016).
const CARD_STATS = `
    SELECT s.card, s.searches, s.lastAt, s.shops, s.traders, s.failed, s.minPrice, s.stocked,
        coalesce(c.clicks, 0) AS clicks
    FROM (
        SELECT name_key, name AS card, count(*) AS searches, max(id) AS id, at AS lastAt, shops, traders, failed,
            min_price AS minPrice, sum(shops > 0) AS stocked
        FROM searches WHERE at >= $since AND known = 1 GROUP BY name_key
    ) AS s
    LEFT JOIN (
        SELECT name_key, count(*) AS clicks FROM clicks WHERE at >= $since GROUP BY name_key
    ) AS c ON c.name_key = s.name_key
    ORDER BY s.searches DESC, s.lastAt DESC, s.id DESC`;

// The searches and offer clicks the statistics (/stats) are counted from. Rows say what, never who (ADR 0016).
export class StatsStore {
    private seenDay = '';
    private seen = new Set<string>();
    private prunedDay = '';
    // UTC hour → its Kyiv day: asking the time zone for each row took most of `trend`'s time
    private readonly dayOfHour = new Map<number, string>();

    constructor(
        private readonly db: Database,
        private readonly now = () => Date.now()
    ) {}

    // A finished card search. `visitor` (VisitorIds) is used only to count a visitor's searches for a card once a
    // day, since the page searches the whole list again on every edit; it isn't stored. `known`: the name was placed
    // as a card, so a typo doesn't show up as a card nobody stocks. Returns whether it was saved.
    recordSearch(visitor: string, result: SearchResult, known: boolean) {
        const at = this.now();
        this.prune(at);
        const nameKey = normalize(result.card);
        const day = new Date(at).toISOString().slice(0, 10);
        if (day !== this.seenDay || this.seen.size >= MAX_SEEN) {
            this.seenDay = day;
            this.seen = new Set();
        }
        const key = `${visitor}\n${nameKey}`;
        if (this.seen.has(key)) return false;
        this.seen.add(key);
        const s = summarize(result);
        this.db
            .query(
                `INSERT INTO searches (at, name, name_key, typed, known, shops, traders, failed, min_price)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                at,
                properName(result.card, result.fullName ?? result.card),
                nameKey,
                result.typed ?? null,
                known ? 1 : 0,
                s.shops,
                s.traders,
                s.failed,
                s.minPrice
            );
        return true;
    }

    recordClick(click: OfferClick) {
        const at = this.now();
        this.prune(at);
        this.db
            .query(
                `INSERT INTO clicks (at, shop, card, name_key, offer_group, view, best, price)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                at,
                click.shop,
                click.card,
                normalize(click.card),
                click.group,
                click.view,
                click.best ? 1 : 0,
                click.price
            );
    }

    // Searches, distinct cards and clicks since `since`; only placed names count as searches
    totals(since: number) {
        const searches = this.db
            .query<{ searches: number; cards: number }, [number]>(
                `SELECT count(*) AS searches, count(DISTINCT name_key) AS cards
                 FROM searches WHERE at >= ? AND known = 1`
            )
            .get(since)!;
        const { clicks } = this.db
            .query<{ clicks: number }, [number]>(
                'SELECT count(*) AS clicks FROM clicks WHERE at >= ?'
            )
            .get(since)!;
        return { ...searches, clicks };
    }

    // Searches and clicks on each of the `days` Kyiv days ending today, oldest first, zeros included. SQLite has no
    // time zones, so rows are counted per UTC hour and the hours put in Kyiv days here: Kyiv's offset is whole hours.
    daily(days: number, at = this.now()): DayStat[] {
        const list = daysEnding(kyivDay(at), days);
        const byDay = new Map(
            list.map((day) => [day, { day, searches: 0, clicks: 0 }])
        );
        const count = (table: 'searches' | 'clicks', where: string) => {
            for (const { day, n } of this.hourly(table, list[0]!, where))
                byDay.get(day)![table] += n;
        };
        count('searches', 'AND known = 1');
        count('clicks', '');
        return [...byDay.values()];
    }

    // Every card in the top `limit` of some of the `days` Kyiv days ending today, by that day's searches or by its
    // clicks, each with both on every day, as `daily` counts them (ADR 0021). The most searched in the days first, then
    // the most clicked, then by name; a day's ties go the same way, so a cut through a tie is the same on every load.
    trend(days: number, limit = TREND_CARDS, at = this.now()): CardTrend[] {
        const list = daysEnding(kyivDay(at), days);
        const index = new Map(list.map((day, i) => [day, i]));
        const cards = new Map<string, CardTrend>();
        const count = (table: 'searches' | 'clicks', where: string) => {
            for (const { key, day, n } of this.hourly(
                table,
                list[0]!,
                where,
                {},
                'name_key'
            )) {
                let card = cards.get(key);
                if (!card) {
                    card = {
                        card: key,
                        searches: list.map(() => 0),
                        clicks: list.map(() => 0),
                        top: []
                    };
                    cards.set(key, card);
                }
                card[table][index.get(day)!]! += n;
            }
        };
        count('searches', 'AND known = 1');
        count('clicks', '');
        if (cards.size === 0) return [];

        // a card's name as its latest search in the days wrote it, else its latest click
        const from = Date.parse(`${list[0]}T00:00:00Z`) - 36 * HOUR_MS;
        for (const table of ['clicks', 'searches'] as const) {
            const name = table === 'searches' ? 'name' : 'card';
            const known = table === 'searches' ? 'AND known = 1' : '';
            for (const row of this.db
                .query<{ key: string; name: string }, { from: number }>(
                    `SELECT name_key AS key, ${name} AS name, max(at) FROM ${table}
                     WHERE at >= $from ${known} GROUP BY name_key`
                )
                .all({ from }))
                if (cards.has(row.key)) cards.get(row.key)!.card = row.name;
        }

        // added up once: the sorts compare thousands of cards, each with a figure for every day
        const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
        const totals = new Map(
            [...cards.values()].map((c) => [
                c,
                { searches: sum(c.searches), clicks: sum(c.clicks) }
            ])
        );
        const total = (c: CardTrend, m: TrendMeasure) => totals.get(c)![m];
        const ordered = [...cards.values()].sort(
            (a, b) =>
                total(b, 'searches') - total(a, 'searches') ||
                total(b, 'clicks') - total(a, 'clicks') ||
                (a.card < b.card ? -1 : a.card > b.card ? 1 : 0)
        );
        for (const m of ['searches', 'clicks'] as const) {
            // each day's cards by the measure's total, as the chart orders them, ties in the order above (stable sort)
            const byDay: CardTrend[][] = list.map(() => []);
            for (const c of [...ordered].sort(
                (a, b) => total(b, m) - total(a, m)
            ))
                c[m].forEach((n, day) => n > 0 && byDay[day]!.push(c));
            byDay.forEach((active, day) => {
                for (const c of active
                    .sort((a, b) => b[m][day]! - a[m][day]!)
                    .slice(0, limit))
                    if (!c.top.includes(m)) c.top.push(m);
            });
        }
        return ordered.filter((c) => c.top.length > 0);
    }

    // Rows counted per UTC hour from `firstDay`'s Kyiv midnight on, each with its Kyiv day: SQLite has no time
    // zones, and Kyiv's offset is whole hours. A day and a half early covers that midnight under any offset; the
    // hours before it fall outside the days and are left out. With `by`, a count per hour and that column.
    private hourly(
        table: 'searches' | 'clicks',
        firstDay: string,
        where: string,
        params: Record<string, string> = {},
        by?: string
    ) {
        const from = Date.parse(`${firstDay}T00:00:00Z`) - 36 * HOUR_MS;
        return this.db
            .query<
                { hour: number; n: number; key: string },
                Record<string, string | number>
            >(
                `SELECT at / ${HOUR_MS} AS hour, count(*) AS n${by ? `, ${by} AS key` : ''} FROM ${table}
                 WHERE at >= $from ${where} GROUP BY hour${by ? ', key' : ''}`
            )
            .all({ ...params, from })
            .map(({ hour, n, key }) => ({ key, n, day: this.dayOf(hour) }))
            .filter((r) => r.day >= firstDay);
    }

    private dayOf(hour: number) {
        let day = this.dayOfHour.get(hour);
        if (day === undefined) {
            day = kyivDay(hour * HOUR_MS);
            this.dayOfHour.set(hour, day);
        }
        return day;
    }

    // The cards searched since `since`, with their latest search's stock and the offers opened for them, and those of
    // them no shop had in any of these searches. One query for both, so ask once and cut the tables to size.
    tables(since: number): CardTables {
        const rows = this.db
            .query<CardStatRow, { since: number }>(CARD_STATS)
            .all({ since })
            .map(({ stocked, ...row }) => ({
                stocked,
                stat: {
                    ...row,
                    traders: row.traders > 0,
                    failed: row.failed > 0
                }
            }));
        return {
            popular: rows.map((r) => r.stat),
            unstocked: rows.filter((r) => r.stocked === 0).map((r) => r.stat)
        };
    }

    // at most once a day, on the first row written that day
    private prune(at: number) {
        const day = new Date(at).toISOString().slice(0, 10);
        if (day === this.prunedDay) return;
        this.prunedDay = day;
        const before = at - KEEP_DAYS * DAY_MS;
        this.db.query('DELETE FROM searches WHERE at < ?').run(before);
        this.db.query('DELETE FROM clicks WHERE at < ?').run(before);
    }
}
