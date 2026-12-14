import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet } from 'lucide-react';
import { STATS_PERIODS, type CardStat, type StatsPeriod } from '@/shared/stats';
import { CARDS, CLICKS, SEARCHES, SHOPS_LOCATIVE, plural } from '@/shared/i18n';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/layout/page-layout';
import { DailyCharts } from '@/components/stats/daily-chart';
import { SERVER_ERROR } from '@/lib/api-error';
import { useLoader } from '@/hooks/use-loader';
import { fetchStats } from '@/lib/account-api';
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
                        file={`popular-${data.days}d`}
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
                        file={`trending-${data.days}d`}
                        trend
                    />
                    <StatsTable
                        title='Карти, яких немає в жодному магазині'
                        empty='Таких карт немає.'
                        rows={data.unstocked}
                        file={`unstocked-${data.days}d`}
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

// A table sorts by any column (in the browser: it holds every row the server sent), and downloads as shown, as .xlsx
function StatsTable({
    title,
    note,
    empty,
    rows,
    file,
    trend = false
}: {
    title: string;
    note?: ReactNode;
    empty: string;
    rows: CardStat[];
    file: string;
    trend?: boolean; // with the change since the period before
}) {
    const [sort, setSort] = useState<StatsSort | null>(null);
    const sorted = useMemo(() => sortStats(rows, sort), [rows, sort]);
    const columns = trend ? TREND_COLUMNS : COLUMNS;

    return (
        <section className='grid gap-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
                <h2 className='text-lg font-semibold'>{title}</h2>
                {rows.length > 0 && (
                    <Button
                        variant='outline'
                        size='sm'
                        onClick={() => download(sorted, title, file, trend)}
                    >
                        <FileSpreadsheet aria-hidden />
                        Excel
                    </Button>
                )}
            </div>
            {note && <p className='text-sm text-muted-foreground'>{note}</p>}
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
