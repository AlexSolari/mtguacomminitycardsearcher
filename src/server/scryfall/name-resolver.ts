import { normalize } from '@/shared/matching';
import { sendSplittingOnRejection } from '@/server/outbound/split-on-rejection';
import type { CardIndex } from '@/server/scryfall/card-index';
import { ShopUnavailableError } from '@/server/outbound/circuit-breaker';
import { logger } from '@/server/observability/logger';
import { HttpError, RequestTimeoutError } from '@/server/outbound/shop-client';
import {
    SCRYFALL_HEADERS,
    scryfallClient
} from '@/server/scryfall/scryfall-client';

// Names already looked up, kept for the life of the process; past this, the oldest go first (ADR 0001).
const MAX_CACHED = 10_000;

// `name` is the card as the user sees it: the typed name when it already is the card or one of its faces, else the
// front face. Shops are asked for it as Scryfall writes it (properName). `fullName` is Scryfall's name for the whole
// card ("Bonecrusher Giant // Stomp"), for APIs that match only that (Nerdik's batch search). Both are the typed name
// when Scryfall can't place it. `foundBy` says what placed it: the local index or Scryfall's API (or its answer,
// cached); absent when nothing did. `unavailable`: Scryfall wasn't asked or didn't answer (paused after a 429, down,
// failing), so the name may still be a card.
export type ResolvedName = {
    name: string;
    fullName: string;
    foundBy?: 'index' | 'scryfall';
    unavailable?: true;
};

// `oneByOne`: a name that needs a single lookup waits for the one before it. For background work, which can take its
// time: a long list of unknown names asked at once overfills the client's queue, so most come back `unavailable`, and
// so do the names users search meanwhile.
export type ResolveOptions = { oneByOne?: boolean };

// `resolveAll` resolves a whole list, a promise per name in list order; without it, each name is resolved alone.
export type NameResolver = {
    resolve(card: string, signal?: AbortSignal): Promise<ResolvedName>;
    resolveAll?(
        cards: string[],
        signal?: AbortSignal,
        options?: ResolveOptions
    ): Promise<ResolvedName>[];
};

// A list this short is looked up name by name (GET /cards/named) rather than in one POST /cards/collection: the two
// endpoints have separate limits, so a short list ahead of a long one (the first cards of a search) is looked up
// while the long one's collection request runs.
const FUZZY_ONLY_MAX = 2;

// Names per POST /cards/collection, Scryfall's maximum (ADR 0001).
const MAX_COLLECTION = 75;

// Requests a rejected collection request may be split into before the rest of its names are looked up one by one
// (ADR 0002).
const SPLIT_REQUESTS = 16;

const isTransient = (err: unknown) =>
    err instanceof RequestTimeoutError ||
    (err instanceof HttpError && err.status >= 500);

// After a 429, Scryfall limits access for 30 s (its rate-limit docs) and its error says "try again after 60 seconds";
// sending more meanwhile risks a block. So lookups stop for this long, and names are searched as typed.
export const RATE_LIMIT_PAUSE_MS = 60_000;

class LookupsPaused extends Error {}

// The subset of Scryfall's card object we read (GET /cards/named?fuzzy=…):
//   { "object": "card", "name": "Overlord of the Balemurk", ... }
//   { "object": "card", "name": "Delver of Secrets // Insectile Aberration",
//     "card_faces": [{ "name": "Delver of Secrets" }, { "name": "Insectile Aberration" }], ... }
// An unknown or ambiguous name ("delver secrets" also fits "Delver of Secrets" and others) is a 404.
type ScryfallCard = { name: string; card_faces?: { name: string }[] };

// What the cache keeps for a name: the card Scryfall found, or null when it found none. Never the ResolvedName: the
// cache is shared by every search, and that depends on how this one typed the name (ADR 0001).
type Lookup = ScryfallCard | null;

// Turns a typed name into the card's real English name before the shops are searched: "overlord balemurk" →
// "Overlord of the Balemurk". The shops search by substring, so a missing word finds nothing.
// The local index (card-names.json) answers most names without a request; Scryfall's API gets the rest: names the
// index can't place with certainty, in another language, or newer than the index.
// Falls back to the name as typed whenever Scryfall can't help: unknown, ambiguous, non-English, or failing.
export class ScryfallNameResolver implements NameResolver {
    private readonly cache = new Map<string, Lookup>();
    private pausedUntil = 0;

    constructor(
        // /cards/named and /cards/collection each allow 2 requests a second (https://scryfall.com/docs/api/rate-limits),
        // so each has its own client and queue. A name that would wait more than 5 s is searched as typed.
        private readonly client = scryfallClient(),
        private readonly now = () => Date.now(),
        private readonly collectionClient = scryfallClient(),
        // none in tests that are about the API
        private readonly index?: Pick<CardIndex, 'find'>
    ) {}

    // Every Scryfall request goes through here, so a 429 stops them all (see RATE_LIMIT_PAUSE_MS).
    private async fetchJson<T>(
        url: string,
        init: RequestInit,
        client = this.client
    ): Promise<T> {
        if (this.now() < this.pausedUntil) throw new LookupsPaused();
        try {
            return await client.fetchJson<T>(url, init);
        } catch (err) {
            if (err instanceof HttpError && err.status === 429) {
                this.pausedUntil = this.now() + RATE_LIMIT_PAUSE_MS;
                logger.warn('Scryfall rate-limited us, pausing name lookups', {
                    pause_s: RATE_LIMIT_PAUSE_MS / 1000,
                    error: err
                });
                throw new LookupsPaused();
            }
            // Scryfall found down: its client logged that once, and lookups resume when it answers again
            if (err instanceof ShopUnavailableError) throw new LookupsPaused();
            throw err;
        }
    }

    async resolve(card: string, signal?: AbortSignal): Promise<ResolvedName> {
        const local = this.index?.find(card);
        if (local) return resolveAs(card, local, 'index');
        return this.lookup(card, signal);
    }

    private async lookup(
        card: string,
        signal?: AbortSignal
    ): Promise<ResolvedName> {
        const key = normalize(card);
        const cached = this.cache.get(key);
        if (cached !== undefined) return resolveAs(card, cached, 'scryfall');

        const url = this.client.url('/cards/named', { fuzzy: card });
        let found: Lookup;
        try {
            found = await this.fetchJson<ScryfallCard>(url, {
                signal,
                headers: SCRYFALL_HEADERS
            });
        } catch (err) {
            if (signal?.aborted) throw err;
            if (err instanceof HttpError && err.status === 404) found = null;
            // already logged once, when the pause began; not cached
            else if (err instanceof LookupsPaused) return unavailable(card);
            else {
                // not cached: the next search tries again
                logger.warn('name lookup failed, searching as typed', {
                    card,
                    error: err
                });
                return unavailable(card);
            }
        }
        this.remember(key, found);
        return resolveAs(card, found, 'scryfall');
    }

    // A list's names. What the index can't place is looked up exactly, 75 names a request (POST /cards/collection);
    // what that misses goes through `lookup` (ADR 0001).
    resolveAll(
        cards: string[],
        signal?: AbortSignal,
        { oneByOne = false }: ResolveOptions = {}
    ): Promise<ResolvedName>[] {
        const keys = cards.map(normalize);
        const local = cards.map((card) => this.index?.find(card));
        // one lookup per name, as first typed
        const missing = new Map<string, string>();
        keys.forEach((key, i) => {
            if (!local[i] && !this.cache.has(key) && !missing.has(key))
                missing.set(key, cards[i]!);
        });
        const exact =
            missing.size > FUZZY_ONLY_MAX
                ? this.lookupExact([...missing.values()], signal)
                : null;
        let last: Promise<unknown> = Promise.resolve();
        const lookupInTurn = (card: string) => {
            const next = last.then(() => this.lookup(card, signal));
            last = next.catch(() => {});
            return next;
        };
        return cards.map(async (card, i) => {
            const found = local[i];
            if (found) return resolveAs(card, found, 'index');
            const key = keys[i]!;
            const cached = this.cache.get(key);
            if (cached !== undefined)
                return resolveAs(card, cached, 'scryfall');
            const exactly = (await exact)?.get(key);
            if (!exactly)
                return oneByOne
                    ? lookupInTurn(card)
                    : this.lookup(card, signal);
            this.remember(key, exactly);
            return resolveAs(card, exactly, 'scryfall');
        });
    }

    // The cards Scryfall finds by exact name (either face, any case), by the normalized name and face names. A failed
    // request finds nothing, so its names fall back to `lookup` one by one.
    //   {"object":"list","not_found":[{"name":"overlord balemurk"}],
    //    "data":[{"name":"Fire // Ice","card_faces":[{"name":"Fire"},{"name":"Ice"}], ...}, ...]}
    private async lookupExact(
        cards: string[],
        signal?: AbortSignal
    ): Promise<Map<string, ScryfallCard>> {
        const found = new Map<string, ScryfallCard>();
        // A request Scryfall rejects for its input is split until only the bad name's fails, up to SPLIT_REQUESTS extra
        // requests a chunk: a bad name costs ~2·log₂(75) requests rather than 75 single lookups (ADR 0002). Names
        // whose request still failed are looked up one by one.
        for (let i = 0; i < cards.length; i += MAX_COLLECTION)
            await sendSplittingOnRejection(
                cards.slice(i, i + MAX_COLLECTION),
                (chunk) => this.lookupChunk(chunk, found, signal),
                (chunk, err) => {
                    if (signal?.aborted) throw err;
                    if (err instanceof LookupsPaused) return;
                    logger.warn(
                        'bulk name lookup failed, looking names up one by one',
                        { count: chunk.length, error: err }
                    );
                },
                { signal, splits: { left: SPLIT_REQUESTS } }
            );
        const missed = cards.filter((c) => !found.has(normalize(c))).length;
        if (missed > 0)
            logger.info('bulk name lookup missed names', {
                count: cards.length,
                missed
            });
        return found;
    }

    // One request's worth of names, into `found`; a failure throws. A timeout or a 5xx is retried once (ADR 0002).
    private async lookupChunk(
        chunk: string[],
        found: Map<string, ScryfallCard>,
        signal?: AbortSignal,
        retried = false
    ): Promise<void> {
        let data: ScryfallCard[] | undefined;
        try {
            ({ data } = await this.fetchJson<{ data?: ScryfallCard[] }>(
                this.collectionClient.url('/cards/collection'),
                {
                    method: 'POST',
                    signal,
                    headers: {
                        ...SCRYFALL_HEADERS,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        identifiers: chunk.map((name) => ({ name }))
                    })
                },
                this.collectionClient
            ));
        } catch (err) {
            if (!retried && !signal?.aborted && isTransient(err))
                return this.lookupChunk(chunk, found, signal, true);
            throw err;
        }
        for (const card of data ?? [])
            for (const name of [
                card.name,
                ...(card.card_faces?.map((f) => f.name) ?? [])
            ])
                found.set(normalize(name), card);
    }

    // Only the names are kept, not Scryfall's whole card object (ADR 0001).
    private remember(key: string, found: Lookup) {
        if (this.cache.size >= MAX_CACHED)
            this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(
            key,
            found && {
                name: found.name,
                ...(found.card_faces && {
                    card_faces: found.card_faces.map(({ name }) => ({ name }))
                })
            }
        );
    }
}

function resolveAs(
    typed: string,
    found: Lookup,
    foundBy?: ResolvedName['foundBy']
): ResolvedName {
    return found
        ? { name: pickName(typed, found), fullName: found.name, foundBy }
        : { name: typed, fullName: typed };
}

const unavailable = (typed: string): ResolvedName => ({
    ...resolveAs(typed, null),
    unavailable: true
});

// Keeps the typed name when it already is the card (or one of its faces), so "Insectile Aberration" isn't
// swapped for the front face, and "aether vial" isn't rewritten for nothing. Otherwise, the front face: shops
// list double-faced cards under it, and a split card's full name ("Fire // Ice") still contains it.
function pickName(typed: string, card: ScryfallCard): string {
    const faces = card.card_faces?.map((f) => f.name) ?? [];
    const q = normalize(typed);
    if ([card.name, ...faces].some((n) => normalize(n) === q)) return typed;
    return faces[0] ?? card.name;
}
