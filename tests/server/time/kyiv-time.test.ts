import { expect, test } from 'bun:test';
import { daysEnding, kyivDay, kyivHour } from '@/server/time/kyiv-time';

test("kyivDay is Kyiv's calendar day, through daylight saving", () => {
    expect(kyivDay(Date.UTC(2026, 0, 15, 21, 59))).toBe('2026-01-15');
    expect(kyivDay(Date.UTC(2026, 0, 15, 22, 0))).toBe('2026-01-16');
    expect(kyivDay(Date.UTC(2026, 6, 15, 20, 59))).toBe('2026-07-15');
    expect(kyivDay(Date.UTC(2026, 6, 15, 21, 0))).toBe('2026-07-16');
});

test('daysEnding counts calendar days back across months, years and clock changes', () => {
    expect(daysEnding('2026-03-02', 3)).toEqual([
        '2026-02-28',
        '2026-03-01',
        '2026-03-02'
    ]);
    expect(daysEnding('2027-01-01', 2)).toEqual(['2026-12-31', '2027-01-01']);
    // Kyiv moves its clocks on 29 March 2026; the days don't care
    expect(daysEnding('2026-03-30', 3)).toEqual([
        '2026-03-28',
        '2026-03-29',
        '2026-03-30'
    ]);
    expect(daysEnding('2026-12-14', 1)).toEqual(['2026-12-14']);
});

test("kyivHour follows Kyiv's clock through daylight saving", () => {
    // winter, UTC+2
    expect(kyivHour(Date.UTC(2026, 0, 15, 0, 30))).toBe(2);
    expect(kyivHour(Date.UTC(2026, 0, 15, 21, 59))).toBe(23);
    expect(kyivHour(Date.UTC(2026, 0, 15, 22, 0))).toBe(0);
    // summer, UTC+3
    expect(kyivHour(Date.UTC(2026, 6, 15, 0, 30))).toBe(3);
    expect(kyivHour(Date.UTC(2026, 6, 15, 20, 59))).toBe(23);
});
