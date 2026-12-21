import { describe, expect, test } from 'bun:test';
import { usdRateHandler } from '@/server/nbu/usd-rate-route';

describe('GET /api/usd-rate', () => {
    test("answers the NBU's rate, cacheable for an hour", async () => {
        const res = await usdRateHandler({
            usd: async () => ({ rate: 41.62, date: '2026-12-21' })
        })();
        expect(res.status).toBe(200);
        expect(res.headers.get('Cache-Control')).toBe('public, max-age=3600');
        expect(await res.json()).toEqual({ rate: 41.62, date: '2026-12-21' });
    });

    test('a 503 while no rate is known', async () => {
        const res = await usdRateHandler({ usd: async () => null })();
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: 'unavailable' });
    });
});
