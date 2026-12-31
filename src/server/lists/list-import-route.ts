import type { ImportedList, ListImportError } from '@/shared/account';
import { normalize } from '@/shared/matching';
import { parseListLink } from '@/server/lists/list-link';
import { MAX_QUANTITY, type ListCard } from '@/server/lists/list-card';
import {
    ListRefreshFailure,
    type ListReader
} from '@/server/lists/list-reader';
import { logger } from '@/server/observability/logger';
import { error } from '@/server/http/json-route';
import {
    RateLimiter,
    tooManyRequests,
    type Bucket
} from '@/server/http/rate-limiter';
import { readJson, SMALL_BODY_BYTES } from '@/server/http/read-body';

// Imports one client may make over time. Each reads a page from the list's source, through the client the nightly
// refresh and the watches' imports share (one request per 5 s per source), so a script importing in a loop would
// hold up everyone's lists. A person pastes a deck or two at a time.
export const LIST_IMPORT_BUCKETS: Bucket[] = [
    { capacity: 3, refillMs: 60_000 },
    { capacity: 20, refillMs: 3_600_000 }
];

const STATUS: Record<Exclude<ListImportError, 'too-many'>, number> = {
    'invalid-link': 400,
    'not-found': 404,
    unreadable: 422,
    'too-large': 422,
    unavailable: 502
};

// A list's rows as the search's card list counts them: each card once (by normalize), in the list's order, with
// the copies of all its printings and finishes added up.
export function listEntries(rows: ListCard[]): ImportedList['cards'] {
    const cards = new Map<string, { name: string; count: number }>();
    for (const row of rows) {
        const key = normalize(row.name);
        if (!key) continue;
        const seen = cards.get(key);
        if (seen)
            seen.count = Math.min(seen.count + row.quantity, MAX_QUANTITY);
        else
            cards.set(key, {
                name: row.name,
                count: Math.min(row.quantity, MAX_QUANTITY)
            });
    }
    return [...cards.values()];
}

// POST /api/import-list {link} → ImportedList | 4xx/5xx {error: ListImportError}, for the search page: a pasted
// MTGGoldfish, ManaBox or Moxfield link becomes the list's cards. No session needed; a client over
// LIST_IMPORT_BUCKETS gets a 429 with Retry-After. Only a link that parses costs a token, as only it reaches the source.
export function listImportHandler(
    reader: Pick<ListReader, 'read'>,
    rate = new RateLimiter(LIST_IMPORT_BUCKETS)
) {
    const fail = (reason: Exclude<ListImportError, 'too-many'>) =>
        error(reason, STATUS[reason]);
    return async (req: Request, client: string): Promise<Response> => {
        const body = await readJson(req, SMALL_BODY_BYTES);
        const link =
            typeof body?.link === 'string'
                ? parseListLink(body.link.trim())
                : null;
        if (!link) return fail('invalid-link');
        const taken = rate.take(client);
        if (!taken.ok)
            return tooManyRequests(taken.retryAfterMs, {
                error: 'too-many' satisfies ListImportError
            });
        try {
            const list = await reader.read(link, req.signal, {
                forImport: true
            });
            const answer: ImportedList = {
                title: list.title ?? null,
                cards: listEntries(list.cards)
            };
            // `client` is the IP, never logged (AGENTS.md)
            logger.info('search list imported', {
                source: link.source,
                cards: answer.cards.length
            });
            return Response.json(answer);
        } catch (err) {
            const reason =
                err instanceof ListRefreshFailure ? err.reason : 'unavailable';
            logger.info('search list import failed', {
                source: link.source,
                reason
            });
            return fail(reason);
        }
    };
}
