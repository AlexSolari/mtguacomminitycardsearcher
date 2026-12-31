import type { Database } from 'bun:sqlite';
import {
    TREND_CARDS,
    type CardStat,
    type CardTrend,
    type DayStat,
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
};

const toCardStat = (row: CardStatRow): CardStat => ({
    ...row,
    traders: row.traders > 0,
    failed: row.failed > 0
});

// Each placed card's searches since $since, numbered newest first, so `latest = 1` is its latest search
const RANKED = `ranked AS (
    SELECT *,
        row_number() OVER (PARTITION BY name_key ORDER BY at DESC, id DESC) AS latest,
        count(*) OVER (PARTITION BY name_key) AS searches,
        max(shops) OVER (PARTITION BY name_key) AS most_shops
    FROM searches WHERE at >= $since AND known = 1
)`;

// A CardStat's columns from a `ranked` row, with the card's clicks since $since
const CARD_STAT = `name AS card, searches, at AS lastAt, shops, traders, failed, min_price AS minPrice,
    (SELECT count(*) FROM clicks WHERE clicks.name_key = ranked.name_key AND clicks.at >= $since) AS clicks`;

type Params = Record<string, number>;
// SQLite's LIMIT for no limit
const ALL = -1;

// The cards searched since $since, most searched first; with `unstocked`, only those no search found in a shop
const cardStatsSql = (unstocked: boolean) => `WITH ${RANKED}
    SELECT ${CARD_STAT}
    FROM ranked WHERE latest = 1 ${unstocked ? 'AND most_shops = 0' : ''}
    ORDER BY searches DESC, at DESC, id DESC`;

// The searches and offer clicks the statistics (/stats) are counted from. Rows say what, never who (ADR 0016).
export class StatsStore {
    private seenDay = '';
    private seen = new Set<string>();
    private prunedDay = '';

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
            for (const { hour, n } of this.hourly(table, list[0]!, where))
                byDay.get(kyivDay(hour * HOUR_MS))![table] += n;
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
            for (const { key, hour, n } of this.hourly(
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
                card[table][index.get(kyivDay(hour * HOUR_MS))!]! += n;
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

        const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
        const total = (c: CardTrend, m: TrendMeasure) => sum(c[m]);
        const ordered = [...cards.values()].sort(
            (a, b) =>
                total(b, 'searches') - total(a, 'searches') ||
                total(b, 'clicks') - total(a, 'clicks') ||
                (a.card < b.card ? -1 : a.card > b.card ? 1 : 0)
        );
        for (const m of ['searches', 'clicks'] as const) {
            // the chart orders a measure's cards by its total, ties in the order above (stable sort)
            const byTotal = [...ordered].sort(
                (a, b) => total(b, m) - total(a, m)
            );
            list.forEach((_, day) => {
                for (const c of byTotal
                    .filter((c) => c[m][day]! > 0)
                    .sort((a, b) => b[m][day]! - a[m][day]!)
                    .slice(0, limit))
                    if (!c.top.includes(m)) c.top.push(m);
            });
        }
        return ordered.filter((c) => c.top.length > 0);
    }

    // Rows counted per UTC hour from `firstDay`'s Kyiv midnight on, for folding into Kyiv days: SQLite has no time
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
            .filter((r) => kyivDay(r.hour * HOUR_MS) >= firstDay);
    }

    // The most searched cards since `since`, with their latest search's stock and the offers opened for them; all
    // of them without a `limit`
    popular(since: number, limit = ALL): CardStat[] {
        return this.rows(cardStatsSql(false), { since }, limit);
    }

    // The most searched cards no shop had in any search since `since`
    unstocked(since: number, limit = ALL): CardStat[] {
        return this.rows(cardStatsSql(true), { since }, limit);
    }

    // How many rows each table has in full, so the page can say it shows only the top ones
    counts(since: number) {
        const count = (sql: string) =>
            this.db
                .query<{ n: number }, Params>(
                    `SELECT count(*) AS n FROM (${sql})`
                )
                .get({ since })!.n;
        return {
            popular: count(cardStatsSql(false)),
            unstocked: count(cardStatsSql(true))
        };
    }

    private rows(sql: string, params: Params, limit: number): CardStat[] {
        return this.db
            .query<CardStatRow, Params>(`${sql} LIMIT $limit`)
            .all({ ...params, limit })
            .map(toCardStat);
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
