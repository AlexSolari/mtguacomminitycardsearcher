import type { DayStat } from '@/shared/stats';
import { CLICKS, SEARCHES, plural, type PluralForms } from '@/shared/i18n';
import { useChartDay } from '@/hooks/use-chart-day';
import { formatDate, formatShortDate } from '@/lib/format';
import {
    CHART_BOX,
    chartPaths,
    dayTime,
    niceTicks,
    tooltipPosition,
    tickLabel
} from '@/lib/stats-chart';

// The statistics tab's daily activity: searches and clicks, each a chart of its own (two scales never share an axis),
// and the same figures in a table. The last day is today, so far.
export function DailyCharts({ days }: { days: DayStat[] | undefined }) {
    // a server from before the charts sends none
    if (!days?.length) return null;
    return (
        <section className='grid gap-2'>
            <h2 className='text-lg font-semibold'>Активність за днями</h2>
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <DailyChart
                    title='Пошуки'
                    days={days}
                    values={days.map((d) => d.searches)}
                    forms={SEARCHES}
                />
                <DailyChart
                    title='Переходи до магазинів'
                    days={days}
                    values={days.map((d) => d.clicks)}
                    forms={CLICKS}
                />
            </div>
            <details>
                <summary className='cursor-pointer text-sm text-muted-foreground hover:text-foreground'>
                    Таблиця за днями
                </summary>
                <div className='mt-2 max-h-80 overflow-auto rounded-md border bg-card'>
                    <table className='w-full text-sm'>
                        <thead className='sticky top-0 bg-card text-left text-muted-foreground'>
                            <tr className='border-b'>
                                <th className='px-3 py-2 font-medium'>День</th>
                                <th className='px-3 py-2 text-right font-medium'>
                                    Пошуки
                                </th>
                                <th className='px-3 py-2 text-right font-medium'>
                                    Переходи
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {[...days].reverse().map((d) => (
                                <tr
                                    key={d.day}
                                    className='border-b last:border-0'
                                >
                                    <td className='px-3 py-1.5 whitespace-nowrap'>
                                        {formatDate(dayTime(d.day))}
                                    </td>
                                    <td className='px-3 py-1.5 text-right tabular-nums'>
                                        {d.searches}
                                    </td>
                                    <td className='px-3 py-1.5 text-right tabular-nums'>
                                        {d.clicks}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </section>
    );
}

// One series over the days: a 2px line over a 10% wash, a hairline grid, and a crosshair that snaps to the nearest
// day on hover, or moves with the arrow keys once the plot has focus (useChartDay). On a touch screen a tap or a
// sideways swipe moves it, and the page keeps the vertical swipes, to scroll (touch-pan-y).
function DailyChart({
    title,
    days,
    values,
    forms
}: {
    title: string;
    days: DayStat[];
    values: number[];
    forms: PluralForms;
}) {
    const { day: active, plot, moveDay } = useChartDay(days.length);
    const ticks = niceTicks(Math.max(...values));
    const top = ticks.at(-1)!;
    const { line, area } = chartPaths(values, top);
    const last = days.length - 1;
    // a single day sits mid-plot
    const x = (i: number) => (last === 0 ? 50 : (i / last) * 100);
    const y = (v: number) => (v / top) * 100;

    const peak = values.indexOf(Math.max(...values));
    const label = `${title}: від ${formatShortDate(dayTime(days[0]!.day))} до сьогодні; найбільше ${plural(values[peak]!, forms)}, ${formatDate(dayTime(days[peak]!.day))}`;

    const dayName = (i: number) =>
        i === last ? 'сьогодні' : formatDate(dayTime(days[i]!.day));
    const read = active ?? last;

    return (
        <figure className='grid gap-2 rounded-md border bg-card p-3'>
            <figcaption className='text-sm font-medium'>{title}</figcaption>
            <div className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-2'>
                <div
                    aria-hidden
                    className='relative h-36 min-w-6 text-right text-xs text-muted-foreground tabular-nums'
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
                    // a slider over the days: a screen reader passes it the arrow keys and reads out the value after
                    // each one. In an image it would keep the keys, and read out nothing inside it (ADR 0018)
                    role='slider'
                    aria-label={label}
                    aria-valuemin={0}
                    aria-valuemax={last}
                    aria-valuenow={read}
                    aria-valuetext={`${dayName(read)}: ${plural(values[read]!, forms)}`}
                    tabIndex={0}
                    className='relative h-36 touch-pan-y touch-pinch-zoom rounded-sm text-chart-1 outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    {...plot}
                    onKeyDown={(e) => {
                        if (moveDay(e.key)) e.preventDefault();
                    }}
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
                        <path d={area} fill='currentColor' fillOpacity={0.1} />
                        <path
                            d={line}
                            fill='none'
                            stroke='currentColor'
                            strokeWidth={2}
                            strokeLinejoin='round'
                            strokeLinecap='round'
                            vectorEffect='non-scaling-stroke'
                        />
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
                                    bottom: `${y(values[active]!)}%`
                                }}
                            />
                            <div
                                role='tooltip'
                                className='pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-sm'
                                style={tooltipPosition(x(active))}
                            >
                                <div className='font-semibold tabular-nums'>
                                    {plural(values[active]!, forms)}
                                </div>
                                <div className='text-muted-foreground'>
                                    {dayName(active)}
                                </div>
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
    );
}
