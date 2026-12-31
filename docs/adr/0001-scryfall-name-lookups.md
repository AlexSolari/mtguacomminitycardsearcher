# 0001. Scryfall name lookups

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

Before the shops are searched, `ScryfallNameResolver` (`src/server/scryfall/name-resolver.ts`) turns a typed name into the card's English name. The local index (`card-names.json`, built by `scripts/update-card-names.ts`) answers most names; Scryfall's API gets the rest. Scryfall allows 2 requests a second per endpoint, shared by every user, and a 429 limits access for 30 s. The rate limits, the 60 s pause after a 429 and the shared collection client are in [AGENTS.md](../../AGENTS.md#traps-each-of-these-has-bitten-before) and not repeated here.

## Decisions

### 1. Scryfall's answers are cached per name for the life of the process, bounded

Card names don't change, so a name looked up once isn't looked up again. The key is the `normalize`d typed name. A 404 is cached too, as `null` (searched as typed). A failed or paused lookup isn't cached, so the next search tries again. The index's answers aren't cached: finding them again costs no request. The cache holds at most `MAX_CACHED` (10,000) names so a stream of junk input can't grow it forever; past that the oldest entry goes first (insertion order; a hit doesn't refresh it).
Where: `src/server/scryfall/name-resolver.ts` (`MAX_CACHED`, `lookup`, `remember`).

### 2. The cache keeps the card, never the `ResolvedName`

The name a search gets depends on how that search typed it (`pickName` keeps the typed name when it already is the card or one of its faces). The cache is shared by every search, so caching the `ResolvedName` would hand one user's "aether vial" to another as "Aether Vial", corrected. Each hit is resolved again from the cached card with `resolveAs`.
Where: `name-resolver.ts` (`Lookup`, `resolveAs`, `pickName`).

### 3. Only the names are cached, not Scryfall's card object

A card object runs to kilobytes and the cache holds thousands, so `remember` keeps `name` and the faces' names only.
Where: `name-resolver.ts` (`remember`).

### 4. A list's misses go to `POST /cards/collection`, 75 names a request, before any single lookup

An exact lookup takes many names at once, so a list costs a request per 75 names (`MAX_COLLECTION`, Scryfall's maximum) rather than one per name. What the index can't place goes there when more than `FUZZY_ONLY_MAX` (2) names are missing; what it doesn't find then goes through `lookup` (`GET /cards/named?fuzzy=`) one by one. A request that times out or gets a 5xx is retried once (`isTransient`): Scryfall was slow or briefly failing, not refusing the names. A request rejected for its input is split in half (see [ADR 0002](0002-batched-shop-apis.md)). Any other failure leaves its names to the single lookups.
A search asks for all its misses at once. Background work passes `oneByOne`, and each waits for the one before it: the queue holds about 11 single lookups (5 s at 500 ms apart) and refuses the rest, so a long list of misses would fail most of its own names and those users search meanwhile.
Where: `name-resolver.ts` (`resolveAll`, `lookupExact`, `lookupChunk`, `isTransient`).

### 5. A bulk lookup's misses are logged

Each miss costs a single lookup of its own, 500 ms apart. A list that mostly misses (names in another language, an export format the list parser doesn't know) shows up as one `bulk name lookup missed names` line with its counts, not only as a burst of single lookups.
Where: `name-resolver.ts` (`lookupExact`).

### 6. Every request to Scryfall sends a `User-Agent` and `Accept: application/json`

Scryfall rejects requests without them.
Where: `SCRYFALL_HEADERS` in `src/server/scryfall/scryfall-client.ts`; `scripts/update-card-names.ts` imports it.

### 7. The card name index leaves out art cards, tokens, emblems and Alchemy cards

Nobody buys singles by these names, and they get in the way of the cards people do buy. Tokens' and emblems' names ("Demon", "Treasure") would shadow real cards'. Art cards are named like the card ("Ragavan // Ragavan"). Arena-only designs and rebalanced copies ("A-Ragavan, Nimble Pilferer") are never on paper and would make the paper card's name ambiguous. The filter is by set type `alchemy`, not by whether a card's listed printing is digital: Tundra's listed printing is an MTGO one.
Where: `scripts/update-card-names.ts` (`SKIP_LAYOUTS`: `art_series`, `token`, `double_faced_token`, `emblem`; `SKIP_SET_TYPES`: `alchemy`).

### 8. Shops are asked for Scryfall's spelling, and the page shows the typed one

A name that already is the card's isn't rewritten on the page, but shops get it as Scryfall writes it (`properName`). MTGin and CartOn find an accented card only with its accents: on 2026-12-31 "Dunedain Blade" and "Nazgul" found nothing there and "Dúnedain Blade" and "Nazgûl" did. Mana Vault and Kartoteka find it either way, even though Kartoteka lists it without them. Nerdik and Magic Swamp are asked by the full name, always Scryfall's. Citadel and PayToWin had no such card in stock to compare. About 100 cards have accents. A name nothing placed goes out as typed.
Where: `searchCard` in `src/server/search/search-route.ts`; card watches search by the stored name, which is Scryfall's too (ADR 0014).

## Consequences

- The cache lives in process memory, one more reason the app runs as one instance.
- A name Scryfall didn't know when first looked up (a card newer than its data) stays unresolved until the process restarts or the entry ages out.
- What's stored (watches, statistics, channels' offers) must not depend on it either: it goes through `properName` (`src/shared/matching.ts`), which gives Scryfall's spelling of the card or the face that was named. Only what the search page shows keeps the typed one.
- Anything added to the cache must not depend on how a search typed the name.
- A list whose names mostly fail the exact lookup costs one fuzzy request per miss at 2 a second; the log line is how to spot it.
- When Scryfall adds a layout or set type for non-paper cards, add it to the exclusions and refresh the index.
