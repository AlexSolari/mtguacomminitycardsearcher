import { mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { logger } from '@/server/observability/logger';
import {
    HttpError,
    ShopClient,
    ShopRequestError
} from '@/server/outbound/shop-client';
import {
    isCardOffer,
    snapshotOffers,
    type MwsinglesOffer,
    type MwsinglesSnapshot
} from '@/server/shops/mwsingles/mwsingles-parser';
import { normalize } from '@/shared/matching';

export const MWSINGLES_BASE = 'https://mwsingles.com';
const INVENTORY_PATH = '/api/partner/v1/inventory';

// The partner API allows 12 inventory requests an hour per key (304s included), and asks for one an hour with a
// small random offset. A check every 5 minutes asks only when the inventory is due, so nothing asks more often than
// that, retries included (ADR 0013).
export const TICK = '*/5 * * * *';
export const POLL_MS = 60 * 60_000;
const JITTER_MS = 5 * 60_000;
const FIRST_RETRY_MS = 5 * 60_000;
// bounds on X-Next-Refresh-At, so an odd header can neither spend the budget nor stop the polling
const MIN_POLL_MS = 30 * 60_000;
const MAX_POLL_MS = 2 * POLL_MS;

// Beside the traders' database, on the same volume, so a restart or a deploy starts from the last snapshot rather
// than spending the budget (or showing nothing) until the next download.
export const inventoryPath = (dbPath: string) =>
    join(dirname(dbPath), 'mwsingles-inventory.json');

type Saved = {
    etag: string | null;
    checkedAt: number;
    nextAt: number;
    offers: MwsinglesOffer[];
};

type Schedule = (cron: string, handler: () => unknown) => { stop(): unknown };

// Magic World's stock, synced hourly from its partner API's snapshot and searched in memory (ADR 0013). A
// snapshot replaces the inventory only when it arrived whole and valid; a 304, an error or a cut-off download keeps
// the last good one. The ETag is saved as given (W/"…") and sent back as If-None-Match.
export class MwsinglesInventory {
    private byName: Map<string, MwsinglesOffer[]> | null = null;
    private offers: MwsinglesOffer[] = [];
    private etag: string | null = null;
    private checkedAt = 0;
    private nextAt = 0;
    private failures = 0;
    private running: Promise<void> | null = null;
    private job?: { stop(): unknown };
    private readonly listeners: (() => void)[] = [];

    constructor(
        // null keeps the inventory in memory only (tests)
        private readonly file: string | null,
        private readonly apiKey = process.env.MWSHOP_API_KEY,
        private readonly client = new ShopClient(MWSINGLES_BASE, {
            // a few MB, gzipped on the way
            timeoutMs: 60_000
        }),
        private readonly now = Date.now,
        private readonly random = Math.random
    ) {}

    // The offers of a card, by its name or its full name (either face of a double-faced card finds it). Throws
    // until there's an inventory, so the shop shows as failed rather than as having nothing.
    find(card: string, fullName = card): MwsinglesOffer[] {
        if (!this.apiKey) throw new Error('MWSHOP_API_KEY is not set');
        if (!this.byName) throw new ShopRequestError('inventory not loaded');
        const found = new Set([
            ...(this.byName.get(normalize(card)) ?? []),
            ...(this.byName.get(normalize(fullName)) ?? [])
        ]);
        return [...found];
    }

    // Called after each new snapshot replaces the inventory (not for a 304, nor for the saved one loaded at start):
    // the card watches compare it with what they last saw.
    onUpdate(listener: () => void) {
        this.listeners.push(listener);
    }

    // The last saved snapshot, if any. A file that can't be read is left for the next download to replace.
    async load(): Promise<void> {
        if (!this.file) return;
        const file = Bun.file(this.file);
        if (!(await file.exists())) return;
        try {
            const saved = (await file.json()) as Saved;
            if (!Array.isArray(saved?.offers))
                throw new Error('no offers in the file');
            this.replace(saved.offers);
            this.etag = typeof saved.etag === 'string' ? saved.etag : null;
            this.checkedAt = Number(saved.checkedAt) || 0;
            this.nextAt = Number(saved.nextAt) || 0;
            logger.info('shop inventory loaded', {
                shop: 'mwsingles',
                offers: this.offers.length,
                checked_at: new Date(this.checkedAt).toISOString()
            });
        } catch (err) {
            logger.warn('shop inventory file unreadable, downloading anew', {
                shop: 'mwsingles',
                error: err
            });
        }
    }

    // Under `bun --hot`, Bun stops the job before each reload; the saved `nextAt` keeps a reload from asking again.
    start(schedule: Schedule = (cron, handler) => Bun.cron(cron, handler)) {
        this.job ??= schedule(TICK, () => this.sync());
        void this.sync();
    }

    stop() {
        this.job?.stop();
        this.job = undefined;
    }

    // Downloads the snapshot if it's due. Never rejects: its caller (the cron job) doesn't wait for it.
    sync(): Promise<void> {
        if (!this.apiKey || this.now() < this.nextAt) return Promise.resolve();
        this.running ??= this.download().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    private async download() {
        const now = this.now();
        try {
            const { json, headers } =
                await this.client.fetchJsonWithHeaders<MwsinglesSnapshot>(
                    this.client.url(INVENTORY_PATH),
                    {
                        headers: {
                            'X-API-Key': this.apiKey!,
                            ...(this.etag && { 'If-None-Match': this.etag })
                        }
                    }
                );
            const offers = this.parsed(json);
            this.replace(offers);
            this.etag = headers.get('etag');
            this.checked(now, headers);
            logger.info('shop inventory updated', {
                shop: 'mwsingles',
                offers: offers.length
            });
            for (const listener of this.listeners) listener();
        } catch (err) {
            if (err instanceof HttpError && err.status === 304 && this.byName)
                this.checked(now, err.headers);
            else this.failed(now, err);
        }
        await this.save();
    }

    private parsed(json: MwsinglesSnapshot) {
        try {
            return snapshotOffers(json);
        } catch (err) {
            throw new ShopRequestError((err as Error).message, {
                url: this.client.url(INVENTORY_PATH)
            });
        }
    }

    // Swaps the whole index at once: a search sees the old inventory or the new one, never a mix.
    private replace(offers: MwsinglesOffer[]) {
        const byName = new Map<string, MwsinglesOffer[]>();
        for (const offer of offers) {
            if (!isCardOffer(offer)) continue;
            const names = [offer.name!, ...offer.name!.split(' // ')];
            for (const key of new Set(names.map(normalize))) {
                const list = byName.get(key);
                if (list) list.push(offer);
                else byName.set(key, [offer]);
            }
        }
        this.offers = offers;
        this.byName = byName;
    }

    // Next time is when the shop's snapshot may refresh (X-Next-Refresh-At), else in an hour, plus the offset.
    private checked(now: number, headers: Headers | undefined) {
        this.failures = 0;
        this.checkedAt = now;
        const at = Date.parse(headers?.get('x-next-refresh-at') ?? '');
        const wait = Number.isFinite(at) ? at - now : POLL_MS;
        this.nextAt =
            now +
            Math.min(Math.max(wait, MIN_POLL_MS), MAX_POLL_MS) +
            this.jitter();
    }

    // 5, 10, 20, 40 minutes, then hourly; a longer Retry-After wins. A refused key is the shop's to fix, so it's
    // an error (and a Sentry event), asked again hourly.
    private failed(now: number, err: unknown) {
        this.failures++;
        const status = err instanceof HttpError ? err.status : undefined;
        const retryAfter =
            Number(
                (err instanceof HttpError && err.headers?.get('retry-after')) ||
                    0
            ) * 1000;
        const backoff =
            status === 401
                ? POLL_MS
                : Math.min(FIRST_RETRY_MS * 2 ** (this.failures - 1), POLL_MS);
        const wait = Math.min(
            Math.max(backoff, Number.isFinite(retryAfter) ? retryAfter : 0),
            MAX_POLL_MS
        );
        this.nextAt = now + wait + this.jitter();
        const fields = {
            shop: 'mwsingles',
            error: err,
            offers: this.byName ? this.offers.length : undefined,
            retry_in_s: Math.round((this.nextAt - now) / 1000)
        };
        if (status === 401)
            logger.error('shop refused the api key, keeping inventory', fields);
        else logger.warn('shop inventory sync failed, keeping it', fields);
    }

    private jitter() {
        return Math.floor(this.random() * JITTER_MS);
    }

    // Written whole to a temporary file, then renamed over the old one, so a crash mid-write leaves the old file.
    private async save() {
        if (!this.file || !this.byName) return;
        const saved: Saved = {
            etag: this.etag,
            checkedAt: this.checkedAt,
            nextAt: this.nextAt,
            offers: this.offers
        };
        const tmp = `${this.file}.tmp`;
        try {
            await mkdir(dirname(this.file), { recursive: true });
            await Bun.write(tmp, JSON.stringify(saved));
            await rename(tmp, this.file);
        } catch (err) {
            logger.warn('shop inventory not saved', {
                shop: 'mwsingles',
                error: err
            });
        }
    }
}
