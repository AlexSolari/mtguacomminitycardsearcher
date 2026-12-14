import { useMemo, useState } from 'react';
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

// The moderators' "Статистика" tab (/admin): the most searched cards, and those no shop had, over a period. A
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

const COLUMNS: { column: StatsSortKey; label: string; numeric?: boolean }[] = [
    { column: 'card', label: 'Карта' },
    { column: 'searches', label: 'Пошуки', numeric: true },
    { column: 'clicks', label: 'Переходи', numeric: true },
    { column: 'lastAt', label: 'Востаннє' },
    { column: 'stock', label: 'Наявність' }
];

// A table sorts by any column (in the browser: it holds every row the server sent), and downloads as shown, as .xlsx
function StatsTable({
    title,
    empty,
    rows,
    file
}: {
    title: string;
    empty: string;
    rows: CardStat[];
    file: string;
}) {
    const [sort, setSort] = useState<StatsSort | null>(null);
    const sorted = useMemo(() => sortStats(rows, sort), [rows, sort]);

    return (
        <section className='grid gap-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
                <h2 className='text-lg font-semibold'>{title}</h2>
                {rows.length > 0 && (
                    <Button
                        variant='outline'
                        size='sm'
                        onClick={() => download(sorted, title, file)}
                    >
                        <FileSpreadsheet aria-hidden />
                        Excel
                    </Button>
                )}
            </div>
            {rows.length === 0 ? (
                <p className='text-muted-foreground'>{empty}</p>
            ) : (
                <div className='overflow-x-auto rounded-md border bg-card'>
                    <table className='w-full text-sm'>
                        <thead className='text-left text-muted-foreground'>
                            <tr className='border-b'>
                                {COLUMNS.map((col) => (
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
function download(rows: CardStat[], title: string, file: string) {
    const blob = new Blob([statsXlsx(title, rows) as BlobPart], {
        type: XLSX_TYPE
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stats-${file}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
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
