import { useId, useMemo, useState, type ReactNode } from 'react';
import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    ChevronDown,
    FileSpreadsheet
} from 'lucide-react';
import {
    STATS_PERIODS,
    TREND_CARDS,
    type CardStat,
    type CardTrend,
    type DayStat,
    type StatsPeriod,
    type StatsTable as TableId,
    type TrendMeasure
} from '@/shared/stats';
import { CARDS, CLICKS, SEARCHES, SHOPS_LOCATIVE, plural } from '@/shared/i18n';
import { Button } from '@/components/ui/button';
import { CardPreview } from '@/components/card-preview';
import { Loading, Notice } from '@/components/layout/page-layout';
import { DailyCharts } from '@/components/stats/daily-chart';
import { TrendChart } from '@/components/stats/trend-chart';
import { SERVER_ERROR } from '@/lib/api-error';
import { useLoader } from '@/hooks/use-loader';
import { toggled } from '@/lib/sets';
import { cn } from '@/lib/utils';
import { fetchStats, fetchStatsRows } from '@/lib/account-api';
import { formatDate, formatPrice } from '@/lib/format';
import { statsSearchUrl } from '@/lib/search-url';
import { XLSX_TYPE } from '@/lib/xlsx';
import {
    nextSort,
    sortStats,
    statsXlsx,
    trendXlsx,
    type StatsSort,
    type StatsSortKey
} from '@/lib/stats-table';
import { trendLines } from '@/lib/stats-chart';

const PERIOD_LABELS: Record<StatsPeriod, string> = {
    7: '7 днів',
    30: '30 днів',
    90: '90 днів',
    365: 'Рік'
};

const TREND_TITLE = `Топ-${TREND_CARDS} карт за днями`;

// The page's foldable sections
type Section = TableId | 'trend';

// The statistics (/stats, StatsPage): the most searched cards, the top ones' searches day by day, and those no shop
// had, over a period. A visitor's searches for a card count once a day, and only names placed as cards count
// (ADR 0016). `onError` gets a failed load (a 401 reloads the page).
export function SearchStats({
    onError
}: {
    onError: (err: unknown) => boolean;
}) {
    const [days, setDays] = useState<StatsPeriod>(STATS_PERIODS[0]);
    // the sections folded to their title; kept here, so loading another period doesn't open them again
    const [folded, setFolded] = useState<ReadonlySet<Section>>(new Set());
    const data = useLoader(() => fetchStats(days), [days], onError);
    const fold = (section: Section) => ({
        open: !folded.has(section),
        onToggle: () => setFolded((f) => toggled(f, section))
    });
    // where a table's full rows come from, for its download
    const source = (table: TableId) => ({
        table,
        days: data!.days,
        total: data!.counts?.[table],
        onError,
        ...fold(table)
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
                    <Trend
                        days={data.daily ?? []}
                        trend={data.trend ?? []}
                        period={data.days}
                        {...fold('trend')}
                    />
                    <StatsTable
                        title='Найпопулярніші карти'
                        empty='Пошуків ще немає.'
                        rows={data.popular}
                        {...source('popular')}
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

// A section whose title folds it to the title and what's beside it (`aside`, `actions`)
function FoldableSection({
    title,
    aside,
    actions,
    open,
    onToggle,
    children
}: {
    title: string;
    aside?: ReactNode;
    actions?: ReactNode;
    open: boolean;
    onToggle: () => void;
    children: ReactNode;
}) {
    const bodyId = useId();
    return (
        <section className='grid gap-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex flex-wrap items-baseline gap-x-3'>
                    <h2 className='text-lg font-semibold'>
                        <button
                            type='button'
                            aria-expanded={open}
                            aria-controls={bodyId}
                            onClick={onToggle}
                            className='inline-flex items-center gap-1.5 rounded-md outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50'
                        >
                            <ChevronDown
                                aria-hidden
                                className={cn(
                                    'size-5 shrink-0 transition-transform',
                                    !open && '-rotate-90'
                                )}
                            />
                            {title}
                        </button>
                    </h2>
                    {aside}
                </div>
                {actions}
            </div>
            <div
                id={bodyId}
                hidden={!open}
                className={cn('grid gap-2', !open && 'hidden')}
            >
                {children}
            </div>
        </section>
    );
}

const MEASURES: [TrendMeasure, string][] = [
    ['searches', 'Пошуки'],
    ['clicks', 'Переходи']
];

// Each day's TREND_CARDS most searched (or clicked) cards, a line each of their searches or clicks per day, with an
// .xlsx of what it shows (ADR 0021)
function Trend({
    days,
    trend,
    period,
    open,
    onToggle
}: {
    days: DayStat[];
    trend: CardTrend[]; // empty from a server before the chart
    period: StatsPeriod;
    open: boolean;
    onToggle: () => void;
}) {
    const [measure, setMeasure] = useState<TrendMeasure>('searches');
    const lines = trendLines(trend, measure);
    const save = () =>
        saveXlsx(
            trendXlsx(TREND_TITLE, days, lines, measure),
            `trend-${measure}-${period}d`
        );
    return (
        <FoldableSection
            title={TREND_TITLE}
            open={open}
            onToggle={onToggle}
            actions={
                lines.length > 0 && (
                    <Button variant='outline' size='sm' onClick={save}>
                        <FileSpreadsheet aria-hidden />
                        Excel
                    </Button>
                )
            }
        >
            {trend.length === 0 || days.length === 0 ? (
                <p className='text-muted-foreground'>
                    Немає пошуків за цей період.
                </p>
            ) : (
                <>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                        <p className='text-sm text-muted-foreground'>
                            Карти, що хоч раз потрапили до топ-{TREND_CARDS}{' '}
                            дня. Оберіть карту, щоб виділити її лінію.
                        </p>
                        <div
                            role='group'
                            aria-label='Що показати'
                            className='flex gap-1'
                        >
                            {MEASURES.map(([m, label]) => (
                                <Button
                                    key={m}
                                    aria-pressed={measure === m}
                                    variant={
                                        measure === m ? 'secondary' : 'ghost'
                                    }
                                    size='sm'
                                    onClick={() => setMeasure(m)}
                                >
                                    {label}
                                </Button>
                            ))}
                        </div>
                    </div>
                    {lines.length > 0 ? (
                        <TrendChart
                            days={days}
                            trend={lines}
                            measure={measure}
                        />
                    ) : (
                        <p className='text-muted-foreground'>
                            Немає переходів за цей період.
                        </p>
                    )}
                </>
            )}
        </FoldableSection>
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

// A table shows the top STATS_ROWS rows the server sent and sorts them by any column. Its .xlsx has every row of the
// table (fetched when the server cut it), in the same sort. Its title folds it, leaving the title, the count and
// the download.
function StatsTable({
    title,
    empty,
    rows,
    table,
    days,
    total = rows.length,
    onError,
    open,
    onToggle
}: {
    title: string;
    empty: string;
    rows: CardStat[];
    table: TableId;
    days: StatsPeriod;
    total?: number; // rows in full; undefined from a server before counts
    onError: (err: unknown) => boolean;
    open: boolean;
    onToggle: () => void;
}) {
    const [sort, setSort] = useState<StatsSort | null>(null);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const sorted = useMemo(() => sortStats(rows, sort), [rows, sort]);
    const cut = total > rows.length;
    const file = `${table}-${days}d`;

    const save = async () => {
        setFailed(false);
        if (!cut) return saveXlsx(statsXlsx(title, sorted), file);
        setSaving(true);
        try {
            const all = await fetchStatsRows(table, days);
            saveXlsx(statsXlsx(title, sortStats(all.rows, sort)), file);
        } catch (err) {
            setFailed(true);
            onError(err);
        } finally {
            setSaving(false);
        }
    };

    return (
        <FoldableSection
            title={title}
            open={open}
            onToggle={onToggle}
            aside={
                cut && (
                    <span className='text-sm text-muted-foreground'>
                        Топ {rows.length} з {total}
                    </span>
                )
            }
            actions={
                rows.length > 0 && (
                    <Button
                        variant='outline'
                        size='sm'
                        disabled={saving}
                        onClick={save}
                    >
                        <FileSpreadsheet aria-hidden />
                        {cut ? `Excel, усі ${total}` : 'Excel'}
                    </Button>
                )
            }
        >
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
                                        <CardPreview card={row.card}>
                                            <a
                                                href={statsSearchUrl(row.card)}
                                                className='text-primary hover:underline'
                                            >
                                                {row.card}
                                            </a>
                                        </CardPreview>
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
        </FoldableSection>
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

// Saves an .xlsx as `stats-<file>-<date>.xlsx`
function saveXlsx(bytes: Uint8Array, file: string) {
    const blob = new Blob([bytes as BlobPart], { type: XLSX_TYPE });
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
