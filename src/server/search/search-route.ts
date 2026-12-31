import { SpanKind, SpanStatusCode, type Span } from '@opentelemetry/api';
import {
    FIRST_REQUEST_CARDS,
    MAX_CARDS_PER_REQUEST
} from '@/shared/search-request';
import { readText } from '@/server/http/read-body';
import {
    isSearchableName,
    MAX_NAME_LENGTH
} from '@/server/search/searchable-name';
import { properName } from '@/shared/matching';
import type { SearchResult, SearchUpdate } from '@/shared/search-result';
import type { ShopLimit } from '@/server/search/card-search-service';
import type { InFlightLimiter } from '@/server/http/in-flight-limiter';
import { logger } from '@/server/observability/logger';
import type {
    NameResolver,
    ResolvedName
} from '@/server/scryfall/name-resolver';
import {
    RateLimiter,
    tooManyRequests,
    type Bucket
} from '@/server/http/rate-limiter';
import {
    countOnSpan,
    endSpan,
    requestContext,
    tracer
} from '@/server/observability/tracing';
import { VisitorIds } from '@/server/observability/visitor-id';

const LOGGED_NAMES = 5;

// A full request is at most MAX_CARDS_PER_REQUEST names of MAX_NAME_LENGTH characters, 4 UTF-8 bytes each at worst,
// plus the JSON around them (ADR 0004).
export const MAX_SEARCH_BYTES = 64 * 1024;
type CardSearch = {
    search(
        card: string,
        signal?: AbortSignal,
        onUpdate?: (partial: SearchResult) => void,
        fullName?: string,
        limit?: ShopLimit,
        urgent?: boolean
    ): Promise<SearchResult>;
};

// How many cards one client may have at one shop at once, across all its requests; the rest wait their turn.
// A card's shops don't wait on each other: a client's list goes through each shop at that shop's own pace, so a slow
// shop (Kartoteka) doesn't hold back the others. The shop queues are shared by every user,
// so a client's long list takes turns with everyone else's cards instead of filling them.
// Batched shops (see CardSearcher) get a much higher cap: the more of a list they get at once, the fewer requests.
export type ShopLimits = { shops: InFlightLimiter; batched: InFlightLimiter };

// Cards one client may search over time (see RateLimiter), cached or not: a few whole lists in a row, then about
// one every 20 s, and 3000 an hour. Searching made-up names misses every cache and spends the budgets all users
// share, so a script has to be held to what a person editing a list does.
export const SEARCH_BUCKETS: Bucket[] = [
    { capacity: 300, refillMs: 60_000 },
    { capacity: 3000, refillMs: 3_600_000 }
];
// Cards one client may have accepted and not yet finished, across its requests. InFlightLimiter holds the rest of a
// list back, but would queue any number of them; a new search cancels the last, so a person needs about one list.
export const MAX_PENDING_CARDS = 3 * MAX_CARDS_PER_REQUEST;

export type ClientLimits = { rate: RateLimiter; maxPendingCards: number };

// Told of each card search that finished (not aborted, not failed, not opened from the statistics), for the
// statistics (StatsStore).
// `known`: the name was placed as a card.
export type SearchRecorder = (
    visitor: string,
    result: SearchResult,
    known: boolean
) => void;

// POST /api/search {cards: string[], urgent?: true, fromStats?: true} (SearchRequest) → NDJSON, one SearchUpdate per line. Each card
// gets a line every time one of its shops finishes, so a slow shop (Kartoteka) doesn't hold back the others; the
// card's last line has no `pending`.
// Lines come in whatever order the shops finish, so each carries the card's index in `cards`.
// Each card fans out to every shop, through `limits` (see ShopLimits). `req.signal` aborts when the client
// disconnects (closed tab, a new search), which cancels the searches and ends the stream.
// The names go through `names` first, so a misspelled or shortened name ("overlord balemurk") is searched under
// the card's real name; the result's `card` is then that name, and `typed` keeps what was sent.
// A name that can't be a card (see isSearchableName) isn't searched; it gets an empty result at once.
// A client over its limits (see ClientLimits) gets a 429 with Retry-After, and nothing is searched.
// Each finished card search goes to `record`, unless the request is marked `fromStats`.
export function searchHandler(
    cardSearch: CardSearch,
    limits: ShopLimits,
    names: NameResolver = {
        resolve: async (card) => ({ name: card, fullName: card })
    },
    visitors = new VisitorIds(),
    clientLimits: ClientLimits = {
        rate: new RateLimiter(SEARCH_BUCKETS),
        maxPendingCards: MAX_PENDING_CARDS
    },
    record: SearchRecorder = () => {}
) {
    const pending = new Map<string, number>();
    const release = (client: string, count: number) => {
        const left = (pending.get(client) ?? 0) - count;
        if (left > 0) pending.set(client, left);
        else pending.delete(client);
    };

    const respond = async (
        req: Request,
        client: string,
        span: Span
    ): Promise<Response> => {
        // set first, so even a request turned away for its size says whose it was
        const visitor = visitors.id(client, req.headers.get('user-agent'));
        span.setAttribute('visitor.id', visitor);
        const limit: ShopLimit = (searcher, run) =>
            (searcher.batched ? limits.batched : limits.shops).run(
                `${client}\n${searcher.shop}`,
                run,
                req.signal
            );
        const searchCard = async (
            card: string,
            resolved: Promise<ResolvedName>,
            onUpdate: (partial: SearchResult) => void,
            urgent: boolean,
            counted: boolean
        ): Promise<SearchResult> => {
            const { name, fullName, foundBy } = await resolved;
            // some shops find a card only as Scryfall writes it, accents included; the result says it as typed
            // (ADR 0001)
            const shopName = foundBy ? properName(name, fullName) : name;
            const named = (result: SearchResult): SearchResult => ({
                ...result,
                card: name,
                ...(foundBy && { fullName }),
                ...(name !== card && { typed: card })
            });
            // counted by source, in the log and on the span (ADR 0005)
            if (name !== card) {
                countOnSpan(
                    span,
                    foundBy === 'index'
                        ? 'search.names_corrected_index'
                        : 'search.names_corrected_scryfall'
                );
                logger.info(
                    foundBy === 'index'
                        ? 'name corrected locally'
                        : 'name corrected via scryfall',
                    { typed: card, card: name, visitor }
                );
            }
            const result = named(
                await cardSearch.search(
                    shopName,
                    req.signal,
                    (partial) => onUpdate(named(partial)),
                    fullName,
                    limit,
                    urgent
                )
            );
            // an aborted search's shops may not all have answered
            if (counted && !req.signal.aborted) {
                try {
                    record(visitor, result, foundBy !== undefined);
                } catch (error) {
                    logger.warn('search not recorded', { error });
                }
            }
            return result;
        };
        const text = await readText(req, MAX_SEARCH_BYTES);
        if (text === null) {
            endSpan(span, { status: 413 });
            return Response.json(
                { error: 'Request too large' },
                { status: 413 }
            );
        }
        let body: {
            cards?: unknown[];
            urgent?: unknown;
            fromStats?: unknown;
        } | null = null;
        try {
            body = JSON.parse(text);
        } catch {
            // not JSON: no cards, answered below like any empty list
        }
        const entries = Array.isArray(body?.cards) ? body.cards : [];
        const sent = entries.flatMap((c, index) =>
            typeof c === 'string' ? [{ card: c.trim(), index }] : []
        );
        const skipped = sent.filter((c) => !isSearchableName(c.card));
        const searched = sent.filter((c) => isSearchableName(c.card));
        const cards = searched.map((c) => c.card);
        // only a request marked urgent, and only its first few cards (see FIRST_REQUEST_CARDS)
        const urgentCards = body?.urgent === true ? FIRST_REQUEST_CARDS : 0;
        // opened from the statistics: not counted, or browsing them would push their cards up (ADR 0018)
        const counted = body?.fromStats !== true;
        logger.info('search', {
            cards: cards.slice(0, LOGGED_NAMES),
            count: cards.length,
            visitor
        });
        // One string, not an array, so Sentry's tables can show it; every name, at most ~15 KB (ADR 0005).
        span.setAttributes({
            'search.cards': cards.join('; '),
            'search.card_count': cards.length
        });
        // Counted before skipping, or skipped names would let a request be any length (ADR 0004).
        if (entries.length > MAX_CARDS_PER_REQUEST) {
            endSpan(span, { status: 400 });
            return Response.json(
                { error: `Too many cards (max ${MAX_CARDS_PER_REQUEST})` },
                { status: 400 }
            );
        }
        // pending first: a request turned away for it shouldn't also spend the client's tokens (ADR 0004)
        const busy = (pending.get(client) ?? 0) + cards.length;
        const taken =
            busy > clientLimits.maxPendingCards
                ? ({ ok: false, retryAfterMs: 1000 } as const)
                : clientLimits.rate.take(client, cards.length);
        if (!taken.ok) {
            const retryAfter = Math.ceil(taken.retryAfterMs / 1000);
            // the visitor id tells which client; the IP is never logged
            logger.warn('search refused', {
                reason:
                    busy > clientLimits.maxPendingCards ? 'pending' : 'rate',
                count: cards.length,
                retryAfter,
                visitor
            });
            span.setAttribute('search.refused_retry_after', retryAfter);
            endSpan(span, { status: 429 });
            return tooManyRequests(taken.retryAfterMs, {
                error: 'Too many searches',
                retryAfter
            });
        }
        pending.set(client, busy);

        const encoder = new TextEncoder();
        const streamResults = async (
            controller: ReadableStreamDefaultController<Uint8Array>
        ) => {
            const send = (update: SearchUpdate) => {
                if (req.signal.aborted) return;
                try {
                    controller.enqueue(
                        encoder.encode(JSON.stringify(update) + '\n')
                    );
                } catch {
                    // the client went away mid-write; the abort cancels the rest
                }
            };
            for (const { card, index } of skipped)
                send({ index, result: { card, links: [], errors: [] } });
            const resolved = names.resolveAll
                ? names.resolveAll(cards, req.signal)
                : cards.map((card) => names.resolve(card, req.signal));
            await Promise.all(
                searched.map(async ({ card, index }, i) => {
                    try {
                        const result = await searchCard(
                            card,
                            resolved[i]!,
                            (partial) => send({ index, result: partial }),
                            i < urgentCards,
                            counted
                        );
                        send({ index, result });
                    } catch (err) {
                        if (req.signal.aborted) return;
                        const message = (err as Error).message;
                        // the status line is long gone, so the failure is reported as the card's result
                        logger.error('card search failed', {
                            card,
                            error: err,
                            visitor
                        });
                        span.addEvent('card search failed', {
                            card,
                            'exception.message': message
                        });
                        span.setStatus({ code: SpanStatusCode.ERROR });
                        send({
                            index,
                            result: {
                                card,
                                links: [],
                                errors: [{ message }]
                            }
                        });
                    }
                })
            );
            endSpan(span, { status: 200, signal: req.signal });
            try {
                controller.close();
            } catch {
                // already cancelled by the client
            }
        };

        const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
                try {
                    await streamResults(controller);
                } finally {
                    release(client, cards.length);
                }
            }
        });
        return new Response(stream, {
            headers: {
                'Content-Type': 'application/x-ndjson; charset=utf-8',
                'Cache-Control': 'no-store'
            }
        });
    };

    // The span ends when the stream does (see `start` above), not when the Response is returned (ADR 0005).
    return (req: Request, client: string): Promise<Response> =>
        tracer.startActiveSpan(
            'POST /api/search',
            {
                kind: SpanKind.SERVER,
                attributes: {
                    'http.request.method': 'POST',
                    'url.path': '/api/search'
                }
            },
            requestContext(req),
            async (span) => {
                try {
                    return await respond(req, client, span);
                } catch (error) {
                    endSpan(span, { error, signal: req.signal });
                    throw error;
                }
            }
        );
}
