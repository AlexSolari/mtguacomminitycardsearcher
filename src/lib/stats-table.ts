// Sorting and the .xlsx export for the moderators' statistics tables (/admin). Browser-only, pure.

import type { CardStat } from '@/shared/stats';
import { xlsx, type XlsxColumn } from '@/lib/xlsx';

export type StatsSortKey =
    'card' | 'searches' | 'growth' | 'clicks' | 'lastAt' | 'stock';
export type StatsSort = { key: StatsSortKey; desc: boolean };

// A column's first click: names A→Я, figures largest first
export const firstDirection = (key: StatsSortKey) => key !== 'card';

// The next sort after a click on `key`: the same column flips, another starts at its first direction
export const nextSort = (sort: StatsSort | null, key: StatsSortKey) =>
    sort?.key === key
        ? { key, desc: !sort.desc }
        : { key, desc: firstDirection(key) };

const NAMES = new Intl.Collator('uk', { sensitivity: 'base' });

// A trending card's searches added since the period before (all of them for a card new in the period)
export const growth = (row: CardStat) => row.searches - (row.previous ?? 0);

// Stock sorts by how many shops had the card, then cheapest first (a card with a price before one without), then
// traders' lists.
function compare(a: CardStat, b: CardStat, key: StatsSortKey) {
    switch (key) {
        case 'card':
            return NAMES.compare(a.card, b.card);
        case 'growth':
            return growth(a) - growth(b) || a.searches - b.searches;
        case 'stock':
            return (
                a.shops - b.shops ||
                (b.minPrice ?? Infinity) - (a.minPrice ?? Infinity) ||
                Number(a.traders) - Number(b.traders)
            );
        default:
            return a[key] - b[key];
    }
}

// A sorted copy; ties keep the server's order (most searched first). `null` is the server's order.
export function sortStats(rows: CardStat[], sort: StatsSort | null) {
    if (!sort) return rows;
    const sign = sort.desc ? -1 : 1;
    return rows
        .map((row, i) => ({ row, i }))
        .sort((a, b) => sign * compare(a.row, b.row, sort.key) || a.i - b.i)
        .map(({ row }) => row);
}

const COLUMNS: XlsxColumn[] = [
    { header: 'Карта', width: 32 },
    { header: 'Пошуки', width: 10 },
    { header: 'Переходи', width: 10 },
    { header: 'Востаннє', width: 17, format: 'date' },
    { header: 'Магазини', width: 10 },
    { header: 'Від, ₴', width: 10, format: 'money' },
    { header: 'У гравців', width: 10 },
    { header: 'Відповіли всі магазини', width: 12 }
];
const PREVIOUS_COLUMN: XlsxColumn = {
    header: 'Пошуки в попередньому періоді',
    width: 14
};

// The rows as a one-sheet .xlsx, in the order given. Figures stay numbers and the date a date, so a spreadsheet
// can sort and sum them. `trend` adds the earlier period's searches, for the trending table.
export function statsXlsx(sheet: string, rows: CardStat[], trend = false) {
    const columns = trend
        ? [COLUMNS[0]!, COLUMNS[1]!, PREVIOUS_COLUMN, ...COLUMNS.slice(2)]
        : COLUMNS;
    return xlsx(
        sheet,
        columns,
        rows.map((r) => [
            r.card,
            r.searches,
            ...(trend ? [r.previous ?? 0] : []),
            r.clicks,
            { date: r.lastAt },
            r.shops,
            r.minPrice,
            r.traders,
            !r.failed
        ])
    );
}
