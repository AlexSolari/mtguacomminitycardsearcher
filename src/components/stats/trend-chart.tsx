import { useState, type KeyboardEvent } from 'react';
import {
    TREND_CARDS,
    type CardTrend,
    type DayStat,
    type TrendMeasure
} from '@/shared/stats';
import { CARDS, CLICKS, SEARCHES, plural } from '@/shared/i18n';
import { useChartDay } from '@/hooks/use-chart-day';
import { formatDate, formatShortDate } from '@/lib/format';
import {
    CHART_BOX,
    chartPaths,
    dayTime,
    dayTop,
    niceTicks,
    tooltipPosition,
    tickLabel
} from '@/lib/stats-chart';
import { cn } from '@/lib/utils';

// The legend's chips before "Ще …": the period's most active cards; the rest wait behind the button
const LEGEND_CARDS = 20;

// Every card in some day's top TREND_CARDS by `measure` (trendLines), each a line of its searches or its clicks per
// day (ADR 0021). Many lines are more than colours can tell apart, so they're all grey but one, the card picked in the
// legend (the most active at first), in the chart's colour; pointing at a card in the legend shows its line for as
// long. A crosshair snaps to the nearest day on hover, or moves with ←/→ once the plot has focus, and its tooltip lists
// that day's top cards, and the picked one if it isn't among them; ↑/↓ pick the card. Touch works as on DailyChart.
// The section's Excel has every figure.
export function TrendChart({
    days,
    trend,
    measure
}: {
    days: DayStat[];
    trend: CardTrend[];
    measure: TrendMeasure;
}) {
    // the picked card by name, so it stays picked when the toggle changes the lines, if it has one there
    const [pickedCard, setPickedCard] = useState<string | null>(null);
    const [pointed, setPointed] = useState<number | null>(null);
    const { day: active, plot, moveDay } = useChartDay(days.length);
    const [expanded, setExpanded] = useState(false);
    const picked = Math.max(
        0,
        trend.findIndex((t) => t.card === pickedCard)
    );
    const shown = Math.min(pointed ?? picked, trend.length - 1);
    const pick = (i: number) => {
        setPickedCard(trend[i]!.card);
        if (i >= LEGEND_CARDS) setExpanded(true);
    };
    const legend = expanded ? trend : trend.slice(0, LEGEND_CARDS);
    const hidden = trend.length - legend.length;

    const ticks = niceTicks(Math.max(...trend.flatMap((t) => t[measure])));
    const top = ticks.at(-1)!;
    const last = days.length - 1;
    // a single day sits mid-plot
    const x = (i: number) => (last === 0 ? 50 : (i / last) * 100);
    const y = (v: number) => (v / top) * 100;
    const totals = trend.map((t) => t[measure].reduce((a, b) => a + b, 0));

    const key = (e: KeyboardEvent<HTMLDivElement>) => {
        const cards: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };
        if (cards[e.key])
            pick((picked + cards[e.key]! + trend.length) % trend.length);
        else if (!moveDay(e.key)) return;
        e.preventDefault();
    };

    const day = (i: number) =>
        i === last ? 'сьогодні' : formatDate(dayTime(days[i]!.day));
    const what = measure === 'searches' ? 'пошуки' : 'переходи до магазинів';
    const forms = measure === 'searches' ? SEARCHES : CLICKS;
    // what the plot, a slider over the days (see DailyChart), is read out as: the picked card first, as ↑/↓
    // change it
    const read = active ?? last;
    const dayTopText = dayTop(trend, read, measure)
        .map((r) => `${trend[r.card]!.card} ${r.value}`)
        .join(', ');
    const valueText = `${day(read)}: ${trend[shown]!.card}, ${plural(trend[shown]![measure][read] ?? 0, forms)}.${dayTopText && ` Топ дня: ${dayTopText}`}`;
    const label = `Топ-${TREND_CARDS} карт кожного дня, ${plural(trend.length, CARDS)}, ${what}, від ${formatShortDate(dayTime(days[0]!.day))} до сьогодні. Виділено ${trend[shown]!.card}: ${plural(totals[shown]!, forms)}.`;

    return (
        <div className='grid gap-3'>
            <figure className='grid gap-2 rounded-md border bg-card p-3'>
                <div className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-2'>
                    <div
                        aria-hidden
                        className='relative h-56 min-w-6 text-right text-xs text-muted-foreground tabular-nums'
                    >
                        {ticks.map((t) => (
                            <span
                                key={t}
                                className='absolute right-0 translate-y-1/2 leading-none'
                                style={{ bottom: `${y(t)}%` }}
                            >
                                {tickLabel(t, top)}
                            </span>
                        ))}
                    </div>
                    <div
                        role='slider'
                        aria-label={label}
                        aria-valuemin={0}
                        aria-valuemax={last}
                        aria-valuenow={read}
                        aria-valuetext={valueText}
                        tabIndex={0}
                        className='relative h-56 touch-pan-y touch-pinch-zoom rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'
                        {...plot}
                        onKeyDown={key}
                    >
                        {ticks.map((t) => (
                            <div
                                key={t}
                                className='absolute inset-x-0 border-t border-border'
                                style={{ bottom: `${y(t)}%` }}
                            />
                        ))}
                        <svg
                            aria-hidden
                            className='absolute inset-0 size-full overflow-visible'
                            viewBox={`0 0 ${CHART_BOX} ${CHART_BOX}`}
                            preserveAspectRatio='none'
                        >
                            {/* the shown line last, so it's drawn over the others */}
                            {[
                                ...trend
                                    .map((_, i) => i)
                                    .filter((i) => i !== shown),
                                shown
                            ].map((i) => (
                                <path
                                    key={trend[i]!.card}
                                    d={chartPaths(trend[i]![measure], top).line}
                                    fill='none'
                                    stroke='currentColor'
                                    strokeWidth={i === shown ? 2 : 1.5}
                                    strokeLinejoin='round'
                                    strokeLinecap='round'
                                    vectorEffect='non-scaling-stroke'
                                    className={
                                        i === shown
                                            ? 'text-chart-1'
                                            : 'text-muted-foreground/30'
                                    }
                                />
                            ))}
                        </svg>
                        {active !== null && (
                            <>
                                <div
                                    className='absolute inset-y-0 w-px bg-muted-foreground/60'
                                    style={{ left: `${x(active)}%` }}
                                />
                                <div
                                    className='absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-chart-1 ring-2 ring-card'
                                    style={{
                                        left: `${x(active)}%`,
                                        bottom: `${y(trend[shown]![measure][active] ?? 0)}%`
                                    }}
                                />
                                <div
                                    role='tooltip'
                                    className='pointer-events-none absolute top-0 z-10 grid gap-0.5 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-sm'
                                    style={tooltipPosition(x(active))}
                                >
                                    <div className='text-muted-foreground'>
                                        {day(active)}
                                    </div>
                                    {[
                                        ...dayTop(trend, active, measure),
                                        {
                                            card: shown,
                                            value:
                                                trend[shown]![measure][
                                                    active
                                                ] ?? 0
                                        }
                                    ]
                                        .filter(
                                            (r, i, rows) =>
                                                rows.findIndex(
                                                    (o) => o.card === r.card
                                                ) === i
                                        )
                                        .map(({ card, value }) => (
                                            <div
                                                key={card}
                                                className={cn(
                                                    'flex gap-2',
                                                    card === shown &&
                                                        'font-semibold'
                                                )}
                                            >
                                                <span className='min-w-5 text-right tabular-nums'>
                                                    {value}
                                                </span>
                                                <span>{trend[card]!.card}</span>
                                            </div>
                                        ))}
                                </div>
                            </>
                        )}
                    </div>
                    <div />
                    <div
                        aria-hidden
                        className='mt-1 flex justify-between text-xs text-muted-foreground'
                    >
                        <span>{formatShortDate(dayTime(days[0]!.day))}</span>
                        <span>сьогодні</span>
                    </div>
                </div>
            </figure>

            {/* the legend picks the coloured line; pointing at a card shows its line meanwhile */}
            <div
                role='group'
                aria-label='Виділити карту'
                className='flex flex-wrap gap-1.5'
                onPointerLeave={() => setPointed(null)}
            >
                {legend.map((t, i) => (
                    <button
                        key={t.card}
                        type='button'
                        aria-pressed={i === picked}
                        onClick={() => pick(i)}
                        onPointerEnter={() => setPointed(i)}
                        onFocus={() => setPointed(i)}
                        onBlur={() => setPointed(null)}
                        className={cn(
                            'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                            i === shown
                                ? 'border-primary/50 bg-primary/10 text-foreground'
                                : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        <span
                            aria-hidden
                            className={cn(
                                'h-0.5 w-3 rounded-full',
                                i === shown
                                    ? 'bg-chart-1'
                                    : 'bg-muted-foreground/40'
                            )}
                        />
                        {t.card}
                        <span className='tabular-nums'>{totals[i]}</span>
                    </button>
                ))}
                {trend.length > LEGEND_CARDS && (
                    <button
                        type='button'
                        aria-expanded={expanded}
                        onClick={() => setExpanded((e) => !e)}
                        className='rounded-md px-2 py-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50'
                    >
                        {expanded ? 'Згорнути' : `Ще ${plural(hidden, CARDS)}`}
                    </button>
                )}
            </div>
        </div>
    );
}
