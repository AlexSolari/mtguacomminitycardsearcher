import { describe, expect, test } from 'bun:test';
import {
    chartPaths,
    dayTime,
    nearestIndex,
    niceTicks,
    rankOnDay,
    tickLabel,
    tooltipPosition
} from '@/lib/stats-chart';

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
            line: 'M0,4L1,0L2,2',
            area: 'M0,4L1,0L2,2L2,4L0,4Z'
        });
    });

    test('a single value is a flat line across', () => {
        expect(chartPaths([3], 4).line).toBe('M0,1L1,1');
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
        { card: 'Sol Ring', searches: [1, 2], clicks: [0, 1] },
        { card: 'Daze', searches: [3, 2], clicks: [0, 0] },
        { card: 'Opt', searches: [0], clicks: [2] }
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
