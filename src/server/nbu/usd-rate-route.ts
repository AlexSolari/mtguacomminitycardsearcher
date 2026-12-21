import { error } from '@/server/http/json-route';
import type { NbuRate } from '@/server/nbu/nbu-rate';

// GET /api/usd-rate: the NBU's dollar rate (NbuUsdRate), or a 503 while none has been fetched. Browsers may keep it
// an hour: it changes once a day, and a day-old rate says its date.
export function usdRateHandler(nbu: Pick<NbuRate, 'usd'>) {
    return async (): Promise<Response> => {
        const rate = await nbu.usd();
        if (!rate) return error('unavailable', 503);
        return Response.json(rate, {
            headers: { 'Cache-Control': 'public, max-age=3600' }
        });
    };
}
