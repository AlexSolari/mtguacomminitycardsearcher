import { describe, expect, test } from 'bun:test';
import { ApiQuota } from '@/server/outbound/api-quota';
import { openTestDatabase } from '../test-database';

const HOUR = 60 * 60_000;
const WINDOWS = [
    { name: 'day', calls: 3, ms: 24 * HOUR },
    { name: 'month', calls: 5, ms: 31 * 24 * HOUR }
];

function quota(db = openTestDatabase()) {
    let now = Date.UTC(2026, 11, 1);
    const q = new ApiQuota(db, 'api', WINDOWS, () => now);
    return {
        q,
        db,
        now: () => now,
        advance: (ms: number) => (now += ms)
    };
}

describe('ApiQuota', () => {
    test("counts each call in every window, until one's allowance is spent", () => {
        const { q } = quota();
        expect(q.take()).toEqual({ ok: true, used: { day: 1, month: 1 } });
        expect(q.take()).toEqual({ ok: true, used: { day: 2, month: 2 } });
        expect(q.take()).toEqual({ ok: true, used: { day: 3, month: 3 } });
        expect(q.take()).toEqual({
            ok: false,
            window: 'day',
            retryAfterMs: 24 * HOUR
        });
    });

    test('peek says what take would, and counts nothing', () => {
        const { q } = quota();
        expect(q.peek()).toEqual({ ok: true, used: { day: 1, month: 1 } });
        expect(q.take()).toEqual({ ok: true, used: { day: 1, month: 1 } });
        q.take();
        q.take();
        expect(q.peek()).toEqual({
            ok: false,
            window: 'day',
            retryAfterMs: 24 * HOUR
        });
    });

    test('a window is rolling: room comes back as its oldest calls leave it', () => {
        const { q, advance } = quota();
        q.take();
        advance(HOUR);
        q.take();
        q.take();
        advance(23 * HOUR - 1);
        expect(q.take()).toMatchObject({ ok: false, retryAfterMs: 1 });
        advance(1);
        // the first call left the day, but not the month
        expect(q.take()).toEqual({ ok: true, used: { day: 3, month: 4 } });
    });

    test("the month's allowance holds across days, and says when the call that frees it leaves", () => {
        const { q, advance } = quota();
        for (let i = 0; i < 5; i++) {
            expect(q.take().ok).toBe(true);
            advance(24 * HOUR);
        }
        expect(q.take()).toEqual({
            ok: false,
            window: 'month',
            retryAfterMs: 26 * 24 * HOUR
        });
    });

    test("refused calls aren't counted, and calls past the longest window are dropped", () => {
        const { q, db, advance } = quota();
        for (let i = 0; i < 4; i++) q.take();
        const rows = () =>
            db.query('SELECT COUNT(*) AS n FROM api_calls').get() as {
                n: number;
            };
        expect(rows().n).toBe(3);
        advance(31 * 24 * HOUR);
        q.take();
        expect(rows().n).toBe(1);
    });

    test('services are counted apart, and a reopened quota keeps the calls', () => {
        const { q, db, now } = quota();
        for (let i = 0; i < 3; i++) q.take();
        expect(new ApiQuota(db, 'other', WINDOWS, now).take().ok).toBe(true);
        expect(new ApiQuota(db, 'api', WINDOWS, now).take().ok).toBe(false);
    });
});
