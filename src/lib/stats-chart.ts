import { TREND_CARDS, type CardTrend, type TrendMeasure } from '@/shared/stats';

// The geometry of the statistics page's daily charts (/stats): the y-axis ticks and the SVG paths. Browser-only, pure.

// Up to `target` + 1 ticks from 0 at a round step (1, 2 or 5 × 10ⁿ, whole numbers), the last at or above `max`.
// An empty series still gets an axis, 0 to 1.
export function niceTicks(max: number, target = 4) {
    const rough = Math.max(max, 1) / target;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = Math.max(
        1,
        [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough)!
    );
    const top = Math.max(step, Math.ceil(max / step) * step);
    return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

const COMPACT = new Intl.NumberFormat('uk', { notation: 'compact' });
const FULL = new Intl.NumberFormat('uk');

// One style per axis: in full under 10 000, compact on an axis that reaches it
export function tickLabel(value: number, top: number) {
    return (top >= 10_000 ? COMPACT : FULL).format(value);
}

// The plots' viewBox is CHART_BOX square, stretched to the plot. Mobile Chrome rasterizes a stretched SVG at its
// viewBox's scale, so one a few units wide (a unit per day) came out blocky and blurred.
export const CHART_BOX = 1000;

// The line through `values` across the CHART_BOX, `top` at its top edge, y growing down; the area closes it along
// the baseline. A single value is a flat line across.
export function chartPaths(values: number[], top: number) {
    const series = values.length === 1 ? [values[0]!, values[0]!] : values;
    const step = CHART_BOX / (series.length - 1);
    const round = (n: number) => Math.round(n * 10) / 10;
    const points = series.map(
        (v, i) =>
            `${round(i * step)},${round(CHART_BOX - (v / top) * CHART_BOX)}`
    );
    const line = `M${points.join('L')}`;
    return {
        line,
        area: `${line}L${CHART_BOX},${CHART_BOX}L0,${CHART_BOX}Z`
    };
}

// The point nearest to a pointer at `fraction` (0–1) of the plot's width
export const nearestIndex = (fraction: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.round(fraction * (count - 1))));

// A YYYY-MM-DD day as a timestamp at its noon UTC, which is the same calendar day in Ukraine, for the date formats
export const dayTime = (day: string) => Date.parse(`${day}T12:00:00Z`);

// Where a tooltip sits beside a crosshair at `left`% of the plot: kept inside the plot near its edges
export function tooltipPosition(left: number) {
    if (left < 20) return { left: `calc(${left}% + 8px)` };
    if (left > 80) return { right: `calc(${100 - left}% + 8px)` };
    return { left: `${left}%`, transform: 'translateX(-50%)' };
}

// The cards' `measure` on day `day`, most first; ties keep the cards' order (the most searched in the period first)
export const rankOnDay = (
    trend: CardTrend[],
    day: number,
    measure: TrendMeasure
) =>
    trend
        .map((t, card) => ({ card, value: t[measure][day] ?? 0 }))
        .sort((a, b) => b.value - a.value || a.card - b.card);

// The day's top `limit` cards by `measure`, as the server picked them: cards without any that day aren't in it
export const dayTop = (
    trend: CardTrend[],
    day: number,
    measure: TrendMeasure,
    limit = TREND_CARDS
) =>
    rankOnDay(trend, day, measure)
        .filter((r) => r.value > 0)
        .slice(0, limit);

const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

// The trend chart's lines for `measure`: the cards that made some day's top by it, the most in the period first, ties
// in the server's order (ADR 0021)
export const trendLines = (trend: CardTrend[], measure: TrendMeasure) =>
    trend
        .filter((t) => t.top.includes(measure))
        .sort((a, b) => total(b[measure]) - total(a[measure]));
