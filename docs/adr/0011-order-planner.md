# 0011. Order planner

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record. Decision 4 added 2026-12-31.

## Context

The order planner (`src/lib/order-plan.ts`, browser-only and pure) says which shop to buy each card of a list from. It uses the same offers as the summary total: exact matches with a price, cheapest first, within stock; auctions and traders' offers never count (AGENTS.md → Prices). We don't know the shops' delivery costs, and there are 8 shops (`ShopId` minus `traders`).

## Decisions

### 1. No delivery cost: show the best plan for each number of shops

Without delivery costs, the cheapest plan simply takes each card's cheapest copies, wherever they are, which can mean ordering from every shop. What weighs against spreading an order is shown instead: the best plan using 1, 2, 3… shops (`planOptions`), and what leaving a shop out would change (`withoutShop`), so the user makes the trade-off.
Where: `planOrder`, `planOptions`, `withoutShop` in `src/lib/order-plan.ts`.

### 2. `planOptions` tries every combination of shops

Every non-empty subset of the candidate shops (`shopsWithOffers`; at most 2^8 − 1 for the 8 shops) is scored, so each row is the true best for its number of shops, not a greedy guess. A plan is ranked by more copies first, then the lower total (`better`). A combination where one of its shops ends up buying nothing is skipped: it's really the smaller combination, which is tried on its own. A row is kept only if it beats the row for one shop fewer, so a fourth shop that saves nothing isn't offered.
Scoring uses `score`, a lean copy of `planOrder` that doesn't build order lines, since it runs for every combination.
Where: `planOptions`, `score`, `better` in `src/lib/order-plan.ts`.

### 3. Entries for the same card are merged before planning or totalling

Two lines of a list can name one card ("Bonecrusher Giant" and "Bonecrusher Giant // Stomp" both resolve to it). Buying for each on its own would count the same copies twice, so `mergeSameCard` merges them first, adding up their counts. An entry is keyed by the card its search found (`result.card`), or its name as typed until then. The merged entry keeps the first entry's fields and result, unless that result is still pending and a later one isn't (both are the same card's offers). Entries keep their order, at their first line.
The summary (`summarize`), the planner (`planCards`) and the traders' matches (`traderMatches`, so a card's trader offers aren't listed twice) all go through it.
Where: `mergeSameCard` in `src/lib/results.ts`; its callers in `src/lib/results.ts` and `src/lib/order-plan.ts`.

### 4. The plan says what couldn't be checked

A plan built while a shop was failing looks complete: a card only that shop has reads as in none of them, and one it has cheaper is bought elsewhere. So the plan shows, before its rows, the shops whose search failed with how many cards each (as the summary does), and the searches that failed as a whole, with why. A shop hidden in the filters is left out: the plan wouldn't buy there anyway.
Where: `searchFailures` in `src/lib/results.ts`, `src/components/search/failed-searches.tsx`.

## Consequences

- If shops' delivery costs become known, the planner should weigh them directly; the per-shop-count rows were the substitute.
- The brute force grows as 2^shops. It's 255 combinations today; a few more shops are fine, but well past a dozen it needs another approach.
- `score` must stay in step with `planOrder` (same offers, same stock rule), or the options and the chosen plan disagree.
- Anything new that counts copies or lists offers per card over a list should go through `mergeSameCard`.
