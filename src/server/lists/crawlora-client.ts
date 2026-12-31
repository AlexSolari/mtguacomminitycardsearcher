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

// The part of it that imports may use: anyone can import a list, without signing in, and the nightly refresh of the
// traders' lists needs the rest. Counted beside the plan's, as a service of its own.
export const CRAWLORA_IMPORT_QUOTA: QuotaWindow[] = [
    { name: 'day', calls: 300, ms: DAY_MS },
    { name: 'month', calls: 1_000, ms: 31 * DAY_MS }
];

// The plan's day or month, or the imports' part of it, is spent: nothing was sent.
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
    private readonly plan: ApiQuota;
    private readonly imports: ApiQuota;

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
        this.plan = new ApiQuota(db, 'crawlora', CRAWLORA_QUOTA, now);
        this.imports = new ApiQuota(
            db,
            'crawlora-import',
            CRAWLORA_IMPORT_QUOTA,
            now
        );
    }

    deckUrl(id: string): string {
        return this.client.url('/api/v1/mtggoldfish/deck', {
            id,
            type: 'paper'
        });
    }

    // An MTGGoldfish deck's paper list, as Crawlora's JSON (parsers/crawlora-mtggoldfish.ts reads it).
    // `forImport`: a user asked for it, so it also needs room in the imports' part of the quota.
    async mtggoldfishDeck(
        id: string,
        {
            signal,
            forImport = false
        }: { signal?: AbortSignal; forImport?: boolean } = {}
    ): Promise<string> {
        // a spent quota is said at once, not after the wait in the queue
        this.checkQuota(forImport);
        // counted when the call is sent: the queue may refuse it, or its caller give up, before that
        const onStart = () => {
            const used = this.checkQuota(forImport);
            if (forImport) this.imports.take();
            this.plan.take();
            // every call costs from the plan, so each is logged with what's been spent (deck numbers are public)
            logger.info('crawlora request', {
                endpoint: 'mtggoldfish/deck',
                deck: id,
                import: forImport,
                calls_day: used.day,
                calls_month: used.month
            });
        };
        try {
            return await this.client.fetchHtml(this.deckUrl(id), {
                signal,
                onStart,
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

    // Throws when a call would find no room; else gives the plan's calls in each window, that one included.
    private checkQuota(forImport: boolean): Record<string, number> {
        const check = (quota: ApiQuota, name: 'imports' | 'plan') => {
            const room = quota.peek();
            if (room.ok) return room.used;
            logger.warn('crawlora quota spent', {
                quota: name,
                window: room.window,
                retry_after_min: Math.ceil(room.retryAfterMs / 60_000)
            });
            throw new CrawloraQuotaSpent(room.window, room.retryAfterMs);
        };
        if (forImport) check(this.imports, 'imports');
        return check(this.plan, 'plan');
    }
}
