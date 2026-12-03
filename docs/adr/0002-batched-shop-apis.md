# 0002. Batched shop APIs

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

MTGin, Nerdik, Mana Vault, Magic Swamp and CartOn have APIs that take many lookups per request under a tight request budget, shared by every user. Their searchers send concurrent searches as one request through `Batcher` (`src/server/outbound/batcher.ts`), one request in flight at a time. Each shop's budget and batch size are in [AGENTS.md](../../AGENTS.md#traps-each-of-these-has-bitten-before). A batch holds different users' cards, so one card's problem must not become everyone's.

## Decisions

### 1. The first waiting item always goes, even one heavier than `maxBatch`

A batch takes waiting items in order up to `maxBatch` total weight, skipping ones that would push it over. The first is taken whatever its weight, so nothing waits forever.
Where: `Batcher.take`.

### 2. A batch whose input the API rejects is split in half and each half retried

One junk name can make the whole request a 400. Splitting isolates it: only the bad item's own request fails, for about 2·log₂(n) extra requests per bad item. Only 400, 413 and 422 split (`rejectsInput`). A 401 or 403 (a bad key or a block) fails every request, so splitting would only spend the budget; a 429 or a timeout isn't the input's fault either. Those fail the whole batch, and each card shows the shop as failed.
`ScryfallNameResolver.lookupExact` (`src/server/scryfall/name-resolver.ts`) splits rejected `/cards/collection` requests through the same helper, capped at `SPLIT_REQUESTS` (16) extra requests per 75-name chunk: one bad name takes about 14 (2·⌈log₂ 75⌉). Past the cap, the chunk's remaining names are looked up one by one.
Where: `sendSplittingOnRejection` and `rejectsInput` (`src/server/outbound/split-on-rejection.ts`), used by `Batcher.sendEntries` and `ScryfallNameResolver.lookupExact`.

### 3. Answers are paired with names by the name each echoes, not by position

The APIs answer in request order, but pairing by position alone would put every card after a dropped or reordered answer on another card's offers: wrong prices, shown without an error, and cached. MTGin (`query.name`), Mana Vault (`query`) and Nerdik (`name`) echo each answer's name as sent, so each name gets the answer echoing it (compared with `normalize`), in its own place or anywhere in the batch. An answer with no echo is taken by position only when there's one answer per name. An echo that isn't a string counts as none, since `normalize` would throw on it and fail the whole batch. A name left without an answer fails on its own with a `ShopRequestError`, not `[]`, which would read as "not in stock" and be cached as such. A mismatch is logged (`batch answers don't match the request`).
Magic Swamp answers with one list of printings for the whole batch, so its searcher sorts them back by `normalize(card_name)` and logs printings under a name it didn't send.
Where: `pairAnswers` in `batcher.ts`; the `send` methods of `GinCardSearcher`, `ManavaultCardSearcher`, `NerdikCardSearcher` and `MagicswampCardSearcher`.

### 4. Each card's answer is parsed in its own `search()`, not for the whole batch

The batch sends raw answers; each searcher's `search()` parses only its card's. An answer the parser chokes on then fails only its own card.
Where: `search` in `gin-card-searcher.ts`, `nerdik-card-searcher.ts`, `magicswamp-card-searcher.ts` and `manavault-card-searcher.ts` (`src/server/shops/<shop>/`).

### 5. Mana Vault's budget mirrors its fixed window, timed from when the window's first request settles

Mana Vault allows 60 requests a minute per IP, in a fixed window that opens at the API's first request after the last window ended (not at :00, and not rolling). `WindowBudget` sends requests at once while the window has budget left, so a search that fits doesn't wait at all; once it's spent, requests wait for the next window.

The API opens its window when it receives the first request, which we can't see. That's always before the request settles here, so our window is timed from then, and is a second longer than a minute for network jitter (`WINDOW_MS`, 61 s): ours never ends before the API's does. A request that straddles the boundary (sent in our window, received in the API's next) isn't counted in our next window, so the budget stays below the API's limit by the most one request can cost: 50 names count as 5 requests, so it's 55 (`BUDGET`). A 429 means the API has counted more than we have (another client on our IP), so it spends the rest of the window (`exhaust()`).
Where: `WindowBudget` in `src/server/outbound/window-budget.ts`; `BUDGET` and `WINDOW_MS` in `src/server/shops/manavault/manavault-card-searcher.ts`.

## Consequences

- A rejected name costs extra requests from a shared budget. `isSearchableName` in `src/server/search/searchable-name.ts` drops names that can't be cards before they reach the shops.
- A new batched API needs an echo field passed to `pairAnswers`, or a way to sort answers back by name; without one, a dropped answer can only be caught when the counts differ.
- Moving parsing into `send` would let one bad answer fail every card in the batch.
- Don't add 401, 403 or 429 to `rejectsInput`.
- Raising Mana Vault's `BUDGET` toward 60, or timing its window from when a request is sent, risks 429s for every user at once.
