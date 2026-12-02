// Sellers' exchange rates (UAH per USD), as typed on /lists.

import { MAX_USD_RATE, MIN_USD_RATE } from '@/shared/account';

// "42,5" or "42.5" → 42.5, to the kopiyka; empty → null (no rate); undefined when it isn't a rate, or is outside the
// bounds the server checks, so a typo is caught before it's sent.
export function parseRate(text: string): number | null | undefined {
    const t = text.trim().replace(',', '.');
    if (t === '') return null;
    const n = Number(t);
    return /^\d+(\.\d+)?$/.test(t) && n >= MIN_USD_RATE && n <= MAX_USD_RATE
        ? Math.round(n * 100) / 100
        : undefined;
}
