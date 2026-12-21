import { logger } from '@/server/observability/logger';
import { ShopClient } from '@/server/outbound/shop-client';
import { kyivDay } from '@/server/time/kyiv-time';
import { MAX_USD_RATE, MIN_USD_RATE } from '@/shared/account';
import type { NbuUsdRate } from '@/shared/nbu-rate';

// The NBU's open data API (bank.gov.ua/ua/open-data/api-dev): no key, no published limit.
export const NBU_API = 'https://bank.gov.ua';

// After a failed request, the next one waits this long, so a down API isn't asked on every page load.
export const RETRY_MS = 10 * 60_000;

// The official rate is set once per day, so one request a Kyiv day is enough: the answer is kept until Kyiv's midnight
// (ADR 0023). Until a day's request succeeds, the last rate fetched is given, with its own date.
//
//   GET /NBUStatService/v1/statdirectory/exchange?valcode=USD&date=20261221&json
//   [{"r030":840,"txt":"Долар США","rate":41.6215,"cc":"USD","exchangedate":"22.12.2026"}]
export class NbuRate {
    private rate: NbuUsdRate | null = null;
    private fetchedOn: string | null = null; // the Kyiv day `rate` was fetched
    private retryAt = 0;
    private inFlight: Promise<NbuUsdRate | null> | null = null;

    constructor(
        private readonly client = new ShopClient(NBU_API, {
            intervalMs: 1_000,
            timeoutMs: 5_000,
            maxWaitMs: 5_000
        }),
        private readonly now = () => Date.now()
    ) {}

    // Today's rate, or the last one fetched while today's can't be; null until one has been.
    async usd(): Promise<NbuUsdRate | null> {
        const today = kyivDay(this.now());
        if (this.fetchedOn === today || this.now() < this.retryAt)
            return this.rate;
        // concurrent callers share one request
        this.inFlight ??= this.fetch(today).finally(() => {
            this.inFlight = null;
        });
        return this.inFlight;
    }

    private async fetch(today: string): Promise<NbuUsdRate | null> {
        try {
            const json = await this.client.fetchJson(
                // without a date the API gives the latest rate set, which in the afternoon is already tomorrow's
                this.client.url('/NBUStatService/v1/statdirectory/exchange', {
                    valcode: 'USD',
                    date: today.replaceAll('-', ''),
                    json: ''
                })
            );
            this.rate = parseNbuRate(json);
            this.fetchedOn = today;
            this.retryAt = 0;
        } catch (error) {
            this.retryAt = this.now() + RETRY_MS;
            logger.warn('nbu rate unavailable', {
                error,
                last: this.rate?.date
            });
        }
        return this.rate;
    }
}

// The API's answer → the rate; throws on anything else, so a changed or broken answer keeps the last good rate.
export function parseNbuRate(json: unknown): NbuUsdRate {
    const row = Array.isArray(json)
        ? json.find((r) => r?.cc === 'USD')
        : undefined;
    const rate = row?.rate;
    const date = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(row?.exchangedate ?? '');
    if (
        typeof rate !== 'number' ||
        !(rate >= MIN_USD_RATE && rate <= MAX_USD_RATE) ||
        !date
    )
        throw new Error('unexpected NBU answer');
    return { rate, date: `${date[3]}-${date[2]}-${date[1]}` };
}
