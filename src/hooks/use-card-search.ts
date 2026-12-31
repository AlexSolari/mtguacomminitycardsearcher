import { useCallback, useEffect, useRef, useState } from 'react';
import type { CardEntry } from '@/lib/decklist';
import { tooManySearches } from '@/shared/i18n';
import { isComplete } from '@/lib/results';
import { cutShort, startRetry, withEarlier } from '@/lib/retry';
import type { SearchResult, SearchUpdate } from '@/shared/search-result';
import {
    MAX_CARDS_PER_REQUEST,
    type SearchRequest
} from '@/shared/search-request';
import { searchRequests } from '@/lib/search-requests';

// One entry per searched card, in list order. The whole list goes in one request (or a few, for a long list), and
// the server streams each card's result each time one of its shops finishes, so sections fill in as their shops
// answer instead of waiting for the slowest one. `result` can be partial: `result.pending` lists the shops still
// searching.
export type SearchEntry = {
    card: string;
    count: number; // copies wanted, from the list's quantity
    result: SearchResult | null;
};

// Reads the NDJSON lines of /api/search as they arrive, passing each update on. Resolves once the stream ends.
async function readUpdates(
    res: Response,
    onUpdate: (update: SearchUpdate) => void
) {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffered = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffered += value;
        const lines = buffered.split('\n');
        buffered = lines.pop()!;
        for (const line of lines)
            if (line.trim()) onUpdate(JSON.parse(line) as SearchUpdate);
    }
    if (buffered.trim()) onUpdate(JSON.parse(buffered) as SearchUpdate);
}

// Searches a list of cards in one request, calling `onResult` with every snapshot the server streams for card `i`.
// Each card's last call has its complete result; a failure becomes a card-level error on every card not yet
// complete, so every card always ends complete. `earlier`: in a retry, each card's result before it.
async function searchCards(
    request: SearchRequest,
    earlier: (SearchResult | null)[],
    signal: AbortSignal,
    onResult: (i: number, result: SearchResult) => void
) {
    const { cards } = request;
    const last: (SearchResult | null)[] = cards.map(() => null);
    const fail = (message: string) =>
        cards.forEach((card, i) => {
            const r = last[i];
            if (r && !r.pending?.length) return;
            onResult(i, cutShort(card, r ?? null, earlier[i] ?? null, message));
        });
    try {
        const res = await fetch('/api/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
            signal
        });
        // over the server's per-visitor limit (SEARCH_BUCKETS in search-route.ts)
        if (res.status === 429)
            throw new Error(tooManySearches(res.headers.get('Retry-After')));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await readUpdates(res, ({ index, result }) => {
            const merged = withEarlier(result, earlier[index] ?? null);
            last[index] = merged;
            onResult(index, merged);
        });
        // the stream ended before every card did (server restart, dropped connection)
        fail('connection closed');
    } catch (err) {
        if (signal.aborted) throw err;
        console.error('search failed', err);
        fail((err as Error).message);
    }
}

export function useCardSearch() {
    const [entries, setEntries] = useState<SearchEntry[] | null>(null);
    const searchRef = useRef<AbortController | null>(null);
    const fromStatsRef = useRef(false); // the search on screen, for its retries

    const submitting = entries?.some((e) => !isComplete(e)) ?? false;

    // Leaving the page cancels the search, which also frees its place in the server's shop queues.
    useEffect(() => () => searchRef.current?.abort(), []);

    // Returns whether a search was started. A search started while another is running replaces it. `fromStats`: the
    // statistics page opened it, so it isn't counted in them.
    function search(cards: CardEntry[], fromStats = false) {
        // one request's worth, which also bounds what a shared link starts on opening (ADR 0004)
        if (cards.length === 0 || cards.length > MAX_CARDS_PER_REQUEST)
            return false;

        searchRef.current?.abort();
        const controller = new AbortController();
        searchRef.current = controller;
        fromStatsRef.current = fromStats;

        setEntries(
            cards.map(({ name, count }) => ({
                card: name,
                count,
                result: null
            }))
        );
        send(
            cards.map(({ name }, at) => ({ name, at, earlier: null })),
            controller.signal
        );
        return true;
    }

    // Searches the cards at `failed` (indexes in `entries`) again, as part of the search on screen: a new search aborts
    // it too. The same function every render, so ResultsPanel (memoized) doesn't re-render while the list is typed.
    const retry = useCallback((entries: SearchEntry[], failed: number[]) => {
        const signal = searchRef.current?.signal;
        if (!signal || signal.aborted || failed.length === 0) return;
        const again = new Set(failed);
        setEntries(
            (prev) =>
                prev &&
                prev.map((e, i) =>
                    again.has(i) && e.result
                        ? { ...e, result: startRetry(e.result) }
                        : e
                )
        );
        send(
            failed.map((at) => ({
                name: entries[at]!.card,
                at,
                earlier: entries[at]!.result
            })),
            signal
        );
    }, []);

    // Sends cards to search, each with its place in the list, and puts the answers there.
    function send(
        cards: { name: string; at: number; earlier: SearchResult | null }[],
        signal: AbortSignal
    ) {
        // in list order, one right after another: the first request's names reach the name lookup's queue first
        for (const { start, request } of searchRequests(
            cards.map((c) => c.name),
            fromStatsRef.current
        )) {
            const sent = cards.slice(start, start + request.cards.length);
            searchCards(
                request,
                sent.map((c) => c.earlier),
                signal,
                (i, result) => {
                    if (signal.aborted) return;
                    setEntries(
                        (prev) =>
                            prev &&
                            prev.map((e, j) =>
                                j === sent[i]!.at ? { ...e, result } : e
                            )
                    );
                }
            ).catch(() => {}); // aborted
        }
    }

    return { entries, submitting, search, retry };
}
