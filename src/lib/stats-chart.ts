// The geometry of the statistics tab's daily charts (/admin): the y-axis ticks and the SVG paths. Browser-only, pure.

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

// The line through `values` in a viewBox `values.length - 1` wide and `top` high, y growing down; the area closes
// it along the baseline. A single value is a flat line across.
export function chartPaths(values: number[], top: number) {
    const points = (
        values.length === 1 ? [values[0]!, values[0]!] : values
    ).map((v, i) => `${i},${top - v}`);
    const line = `M${points.join('L')}`;
    const right = points.length - 1;
    return { line, area: `${line}L${right},${top}L0,${top}Z` };
}

// The point nearest to a pointer at `fraction` (0–1) of the plot's width
export const nearestIndex = (fraction: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.round(fraction * (count - 1))));

// A YYYY-MM-DD day as a timestamp at its noon UTC, which is the same calendar day in Ukraine, for the date formats
export const dayTime = (day: string) => Date.parse(`${day}T12:00:00Z`);
