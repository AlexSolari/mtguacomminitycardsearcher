import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet } from 'lucide-react';
import {
    STATS_PERIODS,
    type CardStat,
    type StatsPeriod,
    type StatsTable as TableId
} from '@/shared/stats';
import { CARDS, CLICKS, SEARCHES, SHOPS_LOCATIVE, plural } from '@/shared/i18n';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/layout/page-layout';
import { DailyCharts } from '@/components/stats/daily-chart';
import { SERVER_ERROR } from '@/lib/api-error';
import { useLoader } from '@/hooks/use-loader';
import { fetchStats, fetchStatsRows } from '@/lib/account-api';
import { formatDate, formatPrice } from '@/lib/format';
import { searchQuery } from '@/lib/search-url';
import { XLSX_TYPE } from '@/lib/xlsx';
import {
    growth,
    nextSort,
    sortStats,
    statsXlsx,
    type StatsSort,
    type StatsSortKey
} from '@/lib/stats-table';

const PERIOD_LABELS: Record<StatsPeriod, string> = {
    7: '7 днів',
    30: '30 днів',
    90: '90 днів',
    365: 'Рік'
};

// what trending compares with, after "з" / "за"
const PREVIOUS_LABELS: Record<StatsPeriod, [string, string]> = {
    7: ['попереднім тижнем', 'попередній тиждень'],
    30: ['попередніми 30 днями', 'попередні 30 днів'],
    90: ['попередніми 90 днями', 'попередні 90 днів'],
    365: ['попереднім роком', 'попередній рік']
};

// The moderators' "Статистика" tab (/admin): the most searched cards, those searched more than in the period before
// (trending), and those no shop had, over a period. A
// visitor's searches for a card count once a day, and only names placed as cards count (ADR 0016). `onError` gets a
// failed load (a 401 reloads the page).
export function SearchStats({
    onError
}: {
    onError: (err: unknown) => boolean;
}) {
    const [days, setDays] = useState<StatsPeriod>(STATS_PERIODS[0]);
    const data = useLoader(() => fetchStats(days), [days], onError);
    // where a table's full rows come from, for its download
    const source = (table: TableId) => ({
        table,
        days: data!.days,
        total: data!.counts?.[table],
        onError
    });

    return (
        <>
            <div
                role='group'
                aria-label='Період'
                className='flex flex-wrap gap-2'
            >
                {[...STATS_PERIODS]
                    .sort((a, b) => a - b)
                    .map((d) => (
                        <Button
                            key={d}
                            aria-pressed={days === d}
                            variant={days === d ? 'secondary' : 'ghost'}
                            size='sm'
                            onClick={() => setDays(d)}
                        >
                            {PERIOD_LABELS[d]}
                        </Button>
                    ))}
            </div>
            {data === undefined ? (
                <Loading />
            ) : data === null ? (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            ) : (
                <>
                    <p className='text-sm text-muted-foreground'>
                        {plural(data.searches, SEARCHES)},{' '}
                        {plural(data.cards, CARDS)},{' '}
                        {plural(data.clicks, CLICKS)} до магазинів. Пошуки
                        одного відвідувача рахуються раз на день.
                    </p>
                    <DailyCharts days={data.daily} />
                    <StatsTable
                        title='Найпопулярніші карти'
                        empty='Пошуків ще немає.'
                        rows={data.popular}
                        {...source('popular')}
                    />
                    <StatsTable
                        title='Набирають популярності'
                        note={trendNote(data.days, data.previous)}
                        empty={
                            data.previous
                                ? 'Жодна карта не набирає популярності.'
                                : `Порівнювати ні з чим: пошуків за ${PREVIOUS_LABELS[data.days][1]} не збережено.`
                        }
                        rows={data.trending ?? []}
                        {...source('trending')}
                        trend
                    />
                    <StatsTable
                        title='Карти, яких немає в жодному магазині'
                        empty='Таких карт немає.'
                        rows={data.unstocked}
                        {...source('unstocked')}
                    />
                </>
            )}
        </>
    );
}

type Column = { column: StatsSortKey; label: string; numeric?: boolean };
const COLUMNS: Column[] = [
    { column: 'card', label: 'Карта' },
    { column: 'searches', label: 'Пошуки', numeric: true },
    { column: 'clicks', label: 'Переходи', numeric: true },
    { column: 'lastAt', label: 'Востаннє' },
    { column: 'stock', label: 'Наявність' }
];
// trending's columns: the change after the searches
const TREND_COLUMNS: Column[] = [
    ...COLUMNS.slice(0, 2),
    { column: 'growth', label: 'Зміна', numeric: true },
    ...COLUMNS.slice(2)
];

// What the trending table compares with, and a warning when the saved searches don't reach back to its start
function trendNote(
    days: StatsPeriod,
    previous: { from: number; complete: boolean } | null
) {
    if (!previous) return undefined;
    const base = `Порівняно з ${PREVIOUS_LABELS[days][0]}; щонайменше 2 пошуки зараз.`;
    return previous.complete
        ? base
        : `${base} Пошуки зберігаються з ${formatDate(previous.from)}, тож попередній період неповний і зростання може бути завищене.`;
}

// A table shows the top STATS_ROWS rows the server sent and sorts them by any column. Its .xlsx has every row of the
// table (fetched when the server cut it), in the same sort.
function StatsTable({
    title,
    note,
    empty,
    rows,
    table,
    days,
    total = rows.length,
    onError,
    trend = false
}: {
    title: string;
    note?: ReactNode;
    empty: string;
    rows: CardStat[];
    table: TableId;
    days: StatsPeriod;
    total?: number; // rows in full; undefined from a server before counts
    onError: (err: unknown) => boolean;
    trend?: boolean; // with the change since the period before
}) {
    const [sort, setSort] = useState<StatsSort | null>(null);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const sorted = useMemo(() => sortStats(rows, sort), [rows, sort]);
    const columns = trend ? TREND_COLUMNS : COLUMNS;
    const cut = total > rows.length;

    const save = async () => {
        setFailed(false);
        if (!cut) return download(sorted, title, `${table}-${days}d`, trend);
        setSaving(true);
        try {
            const all = await fetchStatsRows(table, days);
            download(
                sortStats(all.rows, sort),
                title,
                `${table}-${days}d`,
                trend
            );
        } catch (err) {
            setFailed(true);
            onError(err);
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className='grid gap-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex flex-wrap items-baseline gap-x-3'>
                    <h2 className='text-lg font-semibold'>{title}</h2>
                    {cut && (
                        <span className='text-sm text-muted-foreground'>
                            Топ {rows.length} з {total}
                        </span>
                    )}
                </div>
                {rows.length > 0 && (
                    <Button
                        variant='outline'
                        size='sm'
                        disabled={saving}
                        onClick={save}
                    >
                        <FileSpreadsheet aria-hidden />
                        {cut ? `Excel, усі ${total}` : 'Excel'}
                    </Button>
                )}
            </div>
            {note && <p className='text-sm text-muted-foreground'>{note}</p>}
            {failed && (
                <p role='alert' className='text-sm text-destructive'>
                    {SERVER_ERROR}
                </p>
            )}
            {rows.length === 0 ? (
                <p className='text-muted-foreground'>{empty}</p>
            ) : (
                <div className='overflow-x-auto rounded-md border bg-card'>
                    <table className='w-full text-sm'>
                        <thead className='text-left text-muted-foreground'>
                            <tr className='border-b'>
                                {columns.map((col) => (
                                    <SortHeader
                                        key={col.column}
                                        {...col}
                                        sort={sort}
                                        onSort={() =>
                                            setSort(nextSort(sort, col.column))
                                        }
                                    />
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {sorted.map((row) => (
                                <tr
                                    key={row.card}
                                    className='border-b last:border-0'
                                >
                                    <td className='px-3 py-2'>
                                        <a
                                            href={`/${searchQuery([{ name: row.card, count: 1 }])}`}
                                            className='text-primary hover:underline'
                                        >
                                            {row.card}
                                        </a>
                                    </td>
                                    <td className='px-3 py-2 text-right tabular-nums'>
                                        {row.searches}
                                    </td>
                                    {trend && (
                                        <td className='px-3 py-2 text-right whitespace-nowrap tabular-nums'>
                                            {change(row)}
                                        </td>
                                    )}
                                    <td className='px-3 py-2 text-right tabular-nums'>
                                        {row.clicks}
                                    </td>
                                    <td className='px-3 py-2 whitespace-nowrap text-muted-foreground'>
                                        {formatDate(row.lastAt)}
                                    </td>
                                    <td className='px-3 py-2 text-muted-foreground'>
                                        {stock(row)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

function SortHeader({
    column,
    label,
    numeric,
    sort,
    onSort
}: {
    column: StatsSortKey;
    label: string;
    numeric?: boolean;
    sort: StatsSort | null;
    onSort: () => void;
}) {
    const active = sort?.key === column;
    const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp;
    return (
        <th
            aria-sort={
                active ? (sort.desc ? 'descending' : 'ascending') : undefined
            }
            className={`px-3 py-2 font-medium ${numeric ? 'text-right' : ''}`}
        >
            <button
                type='button'
                onClick={onSort}
                className={`inline-flex items-center gap-1 hover:text-foreground ${active ? 'text-foreground' : ''}`}
            >
                {label}
                <Icon
                    aria-hidden
                    className={`size-3.5 ${active ? '' : 'opacity-50'}`}
                />
            </button>
        </th>
    );
}

// Saves the rows as `<file>-<date>.xlsx`, a sheet named after the table
function download(
    rows: CardStat[],
    title: string,
    file: string,
    trend: boolean
) {
    const blob = new Blob([statsXlsx(title, rows, trend) as BlobPart], {
        type: XLSX_TYPE
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stats-${file}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
}

// "+5 з 2", or "нова" for a card not searched in the period before
function change(row: CardStat) {
    if (!row.previous)
        return (
            <span className='text-emerald-700 dark:text-emerald-400'>нова</span>
        );
    return (
        <>
            <span className='text-emerald-700 dark:text-emerald-400'>
                +{growth(row)}
            </span>{' '}
            <span className='text-muted-foreground'>з {row.previous}</span>
        </>
    );
}

// what the card's latest search found
function stock(row: CardStat) {
    const parts = [
        row.shops > 0
            ? `в ${plural(row.shops, SHOPS_LOCATIVE)}${row.minPrice === null ? '' : `, від ${formatPrice(row.minPrice)}`}`
            : 'немає в магазинах'
    ];
    if (row.traders) parts.push('є у гравців');
    if (row.failed) parts.push('не всі магазини відповіли');
    return parts.join(' · ');
}
