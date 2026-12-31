import { normalize } from '@/shared/matching';
import type { ShopId } from '@/shared/shops';
import type { CardSearcher, ShopResults } from '@/server/search/card-searcher';
import { countOnActiveSpan } from '@/server/observability/tracing';

type Entry = {
    expires: number;
    results: Promise<ShopResults>;
    pending: boolean;
    controller: AbortController;
    waiters: number; // callers still waiting on a pending search; Infinity once one can't give up (no signal)
};

// Remembers one shop's results per card for `ttlMs`. Popular cards get searched over and over, and every miss
// waits in the shop's request queue (see ShopClient). The promise itself is cached, so identical searches that
// are already in flight share one set of requests. Failures aren't cached, nor are partial answers — the next search
// retries.
// Each caller can give up through its own signal; the shared search is aborted only when the last caller
// still waiting on it gives up, which takes its requests out of the shop's queue.
export class CachedCardSearcher implements CardSearcher {
    readonly shop: ShopId;
    readonly batched?: boolean;
    // Insertion order = expiry order (fixed TTL), so expired entries are always at the front.
    private readonly cache = new Map<string, Entry>();

    constructor(
        private readonly inner: CardSearcher,
        private readonly ttlMs = 30 * 60_000
    ) {
        this.shop = inner.shop;
        this.batched = inner.batched;
    }

    search(
        card: string,
        signal?: AbortSignal,
        fullName = card,
        urgent = false
    ): Promise<ShopResults> {
        if (signal?.aborted) return Promise.reject(signal.reason);
        // "Æther Vial" and "aether vial" are the same search. The full name is part of the key: a name searched
        // as typed (Scryfall was down) mustn't answer for the same name once Scryfall has given the full one.
        const key = `${normalize(card)}\n${normalize(fullName)}`;
        const now = Date.now();
        let entry = this.cache.get(key);
        // counted on the search's span, one per card and shop: a joined search still in flight is a hit too
        if (!entry || entry.expires <= now) {
            countOnActiveSpan('cache.misses');
            this.evictExpired(now);
            entry = this.start(key, card, fullName, now, urgent);
        } else countOnActiveSpan('cache.hits');
        return this.wait(key, entry, signal);
    }

    private start(
        key: string,
        card: string,
        fullName: string,
        now: number,
        urgent: boolean
    ): Entry {
        const controller = new AbortController();
        const results = this.inner.search(
            card,
            controller.signal,
            fullName,
            urgent
        );
        const entry: Entry = {
            expires: now + this.ttlMs,
            results,
            pending: true,
            controller,
            waiters: 0
        };
        results.then(
            (found) => {
                entry.pending = false;
                if (found.partial) this.drop(key, entry);
            },
            () => {
                entry.pending = false;
                this.drop(key, entry);
            }
        );
        this.cache.delete(key); // re-insert at the back, keeping the expiry order
        this.cache.set(key, entry);
        return entry;
    }

    // The shared results, or a rejection as soon as this caller's own signal aborts.
    private wait(
        key: string,
        entry: Entry,
        signal?: AbortSignal
    ): Promise<ShopResults> {
        if (!entry.pending) return entry.results;
        if (!signal) {
            entry.waiters = Infinity;
            return entry.results;
        }
        entry.waiters++;
        return new Promise((resolve, reject) => {
            const onAbort = () => {
                reject(signal.reason);
                if (--entry.waiters === 0 && entry.pending) {
                    entry.controller.abort(signal.reason);
                    this.drop(key, entry);
                }
            };
            signal.addEventListener('abort', onAbort, { once: true });
            entry.results
                .finally(() => signal.removeEventListener('abort', onAbort))
                .then(resolve, reject);
        });
    }

    private drop(key: string, entry: Entry) {
        if (this.cache.get(key) === entry) this.cache.delete(key);
    }

    private evictExpired(now: number) {
        for (const [key, entry] of this.cache) {
            if (entry.expires > now) break;
            this.cache.delete(key);
        }
    }
}
