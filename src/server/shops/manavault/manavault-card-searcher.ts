import {
    parseManavault,
    type ManavaultAnswer
} from '@/server/shops/manavault/manavault-parser';
import type { CardResult } from '@/shared/search-result';
import { Batcher, pairAnswers } from '@/server/outbound/batcher';
import type { CardSearcher } from '@/server/search/card-searcher';
import {
    HttpError,
    ShopClient,
    ShopRequestError
} from '@/server/outbound/shop-client';
import { WindowBudget } from '@/server/outbound/window-budget';

// The API takes up to 50 names per request; every 10 names count as one request against the limit (50 names cost 5).
const MAX_BATCH = 50;
const NAMES_PER_REQUEST = 10;
// The API searches by a name's first 100 characters and echoes only those, so longer names (we take up to 150) are
// cut before sending and paired by what was sent; otherwise their answer never pairs and the search fails.
const MAX_QUERY_LENGTH = 100;

// The API allows 60 requests a minute per IP, shared by all our users; 55 and a minute and a second leave room for a
// request that straddles two windows and for network jitter (ADR 0002).
const BUDGET = 55;
const WINDOW_MS = 61_000;

// Who's calling, for Mana Vault's `source`: our site's domain, which Railway sets on deploys; a fixed name elsewhere
// (local runs).
export const manavaultSource = () =>
    process.env.RAILWAY_PUBLIC_DOMAIN || 'mtg-ua-card-searcher';

// Mana Vault's price API (POST /api/v1/prices): every in-stock offer of every printing, no key.
// `offers: true` asks for a row per seller's offer, with its own price and stock; without it, sellers' offers of
// the same printing, finish, condition and language come merged into one "from" row with their stock added up,
// which would price every copy at the cheapest one (ADR 0010).
// Searches are batched (see Batcher) and go out as soon as the minute's budget allows, so a search that fits in it
// isn't held back by the limit at all.
// See https://manavaultstore.com/api/docs.
export class ManavaultCardSearcher implements CardSearcher {
    readonly shop = 'manavault';
    readonly batched = true;
    private readonly batcher = new Batcher<string, ManavaultAnswer>(
        (cards, signal) => this.send(cards, signal),
        MAX_BATCH
    );

    constructor(
        private readonly client = new ShopClient('https://manavaultstore.com'),
        private readonly source = manavaultSource(),
        private readonly budget = new WindowBudget(BUDGET, WINDOW_MS)
    ) {}

    async search(
        card: string,
        signal?: AbortSignal,
        _fullName?: string,
        urgent = false
    ): Promise<CardResult[]> {
        const answer = await this.batcher.add(card, signal, urgent);
        // the batch answers a name it rejects (shorter than 2 letters) with `error` instead of failing the request
        if (answer.error) throw new ShopRequestError(answer.error);
        return parseManavault(answer);
    }

    private async send(cards: string[], signal: AbortSignal) {
        const cost = Math.ceil(cards.length / NAMES_PER_REQUEST);
        const queries = cards.map((c) => c.slice(0, MAX_QUERY_LENGTH));
        const json = await this.budget.run(
            cost,
            async () => {
                try {
                    return await this.client.fetchJson<{
                        answers?: ManavaultAnswer[];
                    }>(this.client.url('/api/v1/prices'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            cards: queries,
                            source: this.source,
                            offers: true
                        }),
                        signal
                    });
                } catch (err) {
                    if (err instanceof HttpError && err.status === 429)
                        this.budget.exhaust();
                    throw err;
                }
            },
            signal
        );
        return pairAnswers(this.shop, queries, json?.answers, (a) => a.query);
    }
}
