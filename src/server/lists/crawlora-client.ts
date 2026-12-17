import type { Database } from 'bun:sqlite';
import { logger } from '@/server/observability/logger';
import { ApiQuota, type QuotaWindow } from '@/server/outbound/api-quota';
import { HttpError, ShopClient } from '@/server/outbound/shop-client';

// Crawlora's hosted API reads MTGGoldfish's deck pages, which are behind a Cloudflare challenge (ADR 0019).
// Its plan allows 5 requests a minute, 500 a day and 2,000 a month, for every user together. The client's spacing
// keeps to the minute (12.5 s, so a rolling minute never holds 6); the day and month are counted in the database, so
// a restart doesn't reset them (ApiQuota). It reads MTGGoldfish live, so it gets longer than a page of our own.
const BASE = 'https://api.crawlora.net';
const INTERVAL_MS = 12_500;
const TIMEOUT_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
export const CRAWLORA_QUOTA: QuotaWindow[] = [
    { name: 'day', calls: 500, ms: DAY_MS },
    { name: 'month', calls: 2_000, ms: 31 * DAY_MS }
];

// The plan's day or month is spent: nothing was sent.
export class CrawloraQuotaSpent extends Error {
    constructor(
        readonly window: string,
        readonly retryAfterMs: number
    ) {
        super(`Crawlora's ${window} quota is spent`);
    }
}

export type CrawloraClientOptions = {
    client?: ShopClient; // in place of its own, for tests
    now?: () => number;
};

export class CrawloraClient {
    private readonly client: ShopClient;
    private readonly quota: ApiQuota;

    constructor(
        private readonly apiKey: string,
        db: Database,
        { client, now }: CrawloraClientOptions = {}
    ) {
        this.client =
            client ??
            new ShopClient(BASE, {
                intervalMs: INTERVAL_MS,
                timeoutMs: TIMEOUT_MS
            });
        this.quota = new ApiQuota(db, 'crawlora', CRAWLORA_QUOTA, now);
    }

    deckUrl(id: string): string {
        return this.client.url('/api/v1/mtggoldfish/deck', {
            id,
            type: 'paper'
        });
    }

    // An MTGGoldfish deck's paper list, as Crawlora's JSON (parsers/crawlora-mtggoldfish.ts reads it).
    async mtggoldfishDeck(id: string, signal?: AbortSignal): Promise<string> {
        const taken = this.quota.take();
        if (!taken.ok) {
            logger.warn('crawlora quota spent', {
                window: taken.window,
                retry_after_min: Math.ceil(taken.retryAfterMs / 60_000)
            });
            throw new CrawloraQuotaSpent(taken.window, taken.retryAfterMs);
        }
        // every call costs from the plan, so each is logged with what's been spent (deck numbers are public)
        logger.info('crawlora request', {
            endpoint: 'mtggoldfish/deck',
            deck: id,
            calls_day: taken.used.day,
            calls_month: taken.used.month
        });
        try {
            return await this.client.fetchHtml(this.deckUrl(id), {
                signal,
                headers: { 'x-api-key': this.apiKey }
            });
        } catch (err) {
            // a key Crawlora doesn't take fails every MTGGoldfish list until someone replaces it
            if (
                err instanceof HttpError &&
                (err.status === 401 || err.status === 403)
            )
                logger.error('crawlora refused the API key', {
                    key: 'CRAWLORA_API_KEY',
                    status: err.status
                });
            throw err;
        }
    }
}
