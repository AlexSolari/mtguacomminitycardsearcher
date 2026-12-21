import { useEffect, useState } from 'react';
import type { NbuUsdRate } from '@/shared/nbu-rate';

// One request per page load, made the first time the mixed order needs it; a failure is null (players without a rate
// of their own then go last) and is asked again on the next load.
let request: Promise<NbuUsdRate | null> | null = null;
let known: NbuUsdRate | null = null;

const load = () =>
    (request ??= fetch('/api/usd-rate')
        .then((res) => (res.ok ? (res.json() as Promise<NbuUsdRate>) : null))
        .catch(() => null)
        .then((rate) => (known = rate)));

// The NBU's dollar rate (ADR 0023), fetched once `needed`; null until it's known.
export function useNbuRate(needed: boolean) {
    const [rate, setRate] = useState(known);
    useEffect(() => {
        if (!needed || rate) return;
        let live = true;
        void load().then((r) => live && setRate(r));
        return () => {
            live = false;
        };
    }, [needed, rate]);
    return rate;
}
