import { describe, expect, test } from 'bun:test';
import {
    chartPaths,
    dayTime,
    dayTop,
    nearestIndex,
    niceTicks,
    rankOnDay,
    tickLabel,
    tooltipPosition,
    trendLines
} from '@/lib/stats-chart';
import type { TrendMeasure } from '@/shared/stats';

describe('niceTicks', () => {
    test('steps by 1, 2 or 5 × 10ⁿ from 0 to at or above the maximum', () => {
        expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
        expect(niceTicks(10)).toEqual([0, 5, 10]);
        expect(niceTicks(37)).toEqual([0, 10, 20, 30, 40]);
        expect(niceTicks(180)).toEqual([0, 50, 100, 150, 200]);
        expect(niceTicks(12_345)).toEqual([0, 5000, 10_000, 15_000]);
    });

    test('whole numbers only, and an axis even for an empty series', () => {
        expect(niceTicks(2)).toEqual([0, 1, 2]);
        expect(niceTicks(0)).toEqual([0, 1]);
    });
});

test('tickLabel writes numbers in full under 10 000, compact on an axis that reaches it', () => {
    expect(tickLabel(5000, 8000)).toMatch(/^5\s000$/u);
    expect(tickLabel(5000, 15_000)).toMatch(/^5\sтис\.$/u);
    expect(tickLabel(0, 15_000)).toBe('0');
});

describe('chartPaths', () => {
    test('a point per value, y growing down from the top tick, and the area closed along the baseline', () => {
        expect(chartPaths([0, 4, 2], 4)).toEqual({
            line: 'M0,1000L500,0L1000,500',
            area: 'M0,1000L500,0L1000,500L1000,1000L0,1000Z'
        });
    });

    test('a single value is a flat line across', () => {
        expect(chartPaths([3], 4).line).toBe('M0,250L1000,250');
    });
});

test('nearestIndex snaps to the closest point, and stays within the series', () => {
    expect(nearestIndex(0.45, 3)).toBe(1);
    expect(nearestIndex(0.8, 3)).toBe(2);
    expect(nearestIndex(-0.2, 3)).toBe(0);
    expect(nearestIndex(1.3, 3)).toBe(2);
});

test('dayTime is noon UTC on the day', () => {
    expect(new Date(dayTime('2026-12-14')).toISOString()).toBe(
        '2026-12-14T12:00:00.000Z'
    );
});

test('tooltipPosition keeps the tooltip inside the plot near its edges', () => {
    expect(tooltipPosition(10)).toEqual({ left: 'calc(10% + 8px)' });
    expect(tooltipPosition(50)).toEqual({
        left: '50%',
        transform: 'translateX(-50%)'
    });
    expect(tooltipPosition(90)).toEqual({ right: 'calc(10% + 8px)' });
});

test("rankOnDay orders the cards by that day's searches or clicks; ties keep the cards' order", () => {
    const trend = [
        { card: 'Sol Ring', searches: [1, 2], clicks: [0, 1], top: [] },
        { card: 'Daze', searches: [3, 2], clicks: [0, 0], top: [] },
        { card: 'Opt', searches: [0], clicks: [2], top: [] }
    ];
    expect(rankOnDay(trend, 0, 'searches')).toEqual([
        { card: 1, value: 3 },
        { card: 0, value: 1 },
        { card: 2, value: 0 }
    ]);
    expect(rankOnDay(trend, 1, 'searches').map((r) => r.card)).toEqual([
        0, 1, 2
    ]);
    expect(rankOnDay(trend, 0, 'clicks').map((r) => r.card)).toEqual([2, 0, 1]);
});

test("dayTop is the day's top cards by a measure, without those that had none", () => {
    const trend = [
        { card: 'Sol Ring', searches: [1, 0], clicks: [0, 0], top: [] },
        { card: 'Daze', searches: [3, 0], clicks: [0, 0], top: [] },
        { card: 'Opt', searches: [1, 2], clicks: [0, 0], top: [] }
    ];
    expect(dayTop(trend, 0, 'searches')).toEqual([
        { card: 1, value: 3 },
        { card: 0, value: 1 },
        { card: 2, value: 1 }
    ]);
    // a tie at the cut keeps the cards' order
    expect(dayTop(trend, 0, 'searches', 2).map((r) => r.card)).toEqual([1, 0]);
    expect(dayTop(trend, 1, 'searches')).toEqual([{ card: 2, value: 2 }]);
    expect(dayTop(trend, 0, 'clicks')).toEqual([]);
});

test("trendLines are a measure's cards, the most in the period first, ties in the server's order", () => {
    const sol = {
        card: 'Sol Ring',
        searches: [3, 1],
        clicks: [0, 1],
        top: ['searches', 'clicks'] as TrendMeasure[]
    };
    const daze = {
        card: 'Daze',
        searches: [1, 0],
        clicks: [2, 2],
        top: ['searches', 'clicks'] as TrendMeasure[]
    };
    const opt = {
        card: 'Opt',
        searches: [0, 1],
        clicks: [0, 0],
        top: ['searches'] as TrendMeasure[]
    };
    const bolt = {
        card: 'Lightning Bolt',
        searches: [0, 0],
        clicks: [1, 0],
        top: ['clicks'] as TrendMeasure[]
    };
    const trend = [sol, daze, opt, bolt];
    expect(trendLines(trend, 'searches')).toEqual([sol, daze, opt]);
    expect(trendLines(trend, 'clicks')).toEqual([daze, sol, bolt]);
    // the server's order isn't changed
    expect(trend).toEqual([sol, daze, opt, bolt]);
});
