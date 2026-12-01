import {
    parseMwsingles,
    type MwsinglesLine,
    type MwsinglesReview
} from '@/server/shops/mwsingles/mwsingles-parser';
import type { CardResult } from '@/shared/search-result';
import { Batcher, pairAnswers } from '@/server/outbound/batcher';
import type { CardSearcher } from '@/server/search/card-searcher';
import { logger } from '@/server/observability/logger';
import {
    HttpError,
    ShopClient,
    ShopRequestError
} from '@/server/outbound/shop-client';

// Lines per decklist check: assumed until the shop confirms its limit.
export const MAX_BATCH = 100;

export type MwsinglesSession = { cookie: string; csrf: string };

// The decklist check is a POST, so it wants the session cookie and its CSRF token, both from /api/session
// (`mwshop_session`, kept 30 days): {"csrf_token":"…","user":null,…}.
export async function openSession(
    client: ShopClient,
    signal?: AbortSignal
): Promise<MwsinglesSession> {
    const { json, headers } = await client.fetchJsonWithHeaders<{
        csrf_token?: unknown;
    }>(client.url('/api/session'), { signal });
    const cookie = headers
        .getSetCookie()
        .map((c) => c.split(';')[0]!.trim())
        .filter(Boolean)
        .join('; ');
    const csrf = json?.csrf_token;
    if (!cookie || typeof csrf !== 'string' || !csrf)
        throw new ShopRequestError('no session');
    return { cookie, csrf };
}

// A session the shop no longer knows: 403 {"detail":{"code":"csrf_expired",…}}.
const sessionExpired = (err: unknown) =>
    err instanceof HttpError &&
    err.status === 403 &&
    (err.body ?? '').includes('csrf');

// Magic World (mwsingles.com) is a React Router app over a JSON API. Its decklist check (/list) takes a whole list
// in one request and matches names exactly, either face of a double-faced card included, so searches are batched
// like the other API shops' (see Batcher): one line per card, "1 <name>".
export class MwsinglesCardSearcher implements CardSearcher {
    readonly shop = 'mwsingles';
    readonly batched = true;
    private session: MwsinglesSession | null = null;
    private readonly batcher = new Batcher<string, MwsinglesLine>(
        (names, signal) => this.send(names, signal),
        MAX_BATCH
    );

    constructor(
        // At most 120 requests a minute, session requests included: assumed until the shop confirms its limit.
        private readonly client = new ShopClient('https://mwsingles.com', {
            intervalMs: 500
        })
    ) {}

    // Parsed per card, not for the whole batch, so a bad variant fails only its own card (ADR 0002).
    async search(
        card: string,
        signal?: AbortSignal,
        fullName = card,
        urgent = false
    ): Promise<CardResult[]> {
        const line = await this.batcher.add(fullName, signal, urgent);
        return parseMwsingles(line, this.client.baseUrl);
    }

    // Each line echoes its card's name (`name`), which pairs it with the card (pairAnswers).
    private async send(names: string[], signal: AbortSignal) {
        // the same card searched by two users at once goes in once
        const unique = [...new Set(names)];
        // a line break in a name would split it into two lines
        const text = unique
            .map((name) => `1 ${name.replace(/\s+/g, ' ')}`)
            .join('\n');
        const json = await this.review(text, signal);
        const paired = pairAnswers(
            this.shop,
            unique,
            json?.lines,
            (line) => line?.name
        );
        const byName = new Map(unique.map((name, i) => [name, paired[i]!]));
        return names.map((name) => byName.get(name)!);
    }

    // One request at a time (Batcher), so the session is never opened twice at once. A session that has expired is
    // opened again, once.
    private async review(
        text: string,
        signal: AbortSignal
    ): Promise<MwsinglesReview> {
        for (let retried = false; ; retried = true) {
            this.session ??= await openSession(this.client, signal);
            try {
                return await this.client.fetchJson<MwsinglesReview>(
                    this.client.url('/api/list/review'),
                    {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Cookie: this.session.cookie,
                            'X-CSRF-Token': this.session.csrf
                        },
                        body: JSON.stringify({ game: 'mtg', text }),
                        signal
                    }
                );
            } catch (err) {
                if (retried || !sessionExpired(err)) throw err;
                logger.info('shop session expired, opening a new one', {
                    shop: this.shop
                });
                this.session = null;
            }
        }
    }
}
