import { parseCitadel } from '@/server/shops/citadel/citadel-parser';
import type { CardResult } from '@/shared/search-result';
import { warnIfEmpty, type CardSearcher } from '@/server/search/card-searcher';
import { ShopClient } from '@/server/outbound/shop-client';

// The singles search page, rendered on the server. `q` matches part of the name; only the first page (24 items)
// is fetched (ADR 0009).
export class CitadelCardSearcher implements CardSearcher {
    readonly shop = 'citadel';

    constructor(
        private readonly client = new ShopClient('https://citadel.kyiv.ua')
    ) {}

    async search(card: string, signal?: AbortSignal): Promise<CardResult[]> {
        const url = this.client.url('/singles', { q: card });
        return warnIfEmpty(
            this.shop,
            url,
            parseCitadel(
                await this.client.fetchHtml(url, { signal }),
                this.client.baseUrl
            )
        );
    }
}
