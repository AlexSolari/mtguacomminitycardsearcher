# 0010. How offers become results

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

Each shop's parser turns its listings into `CardResult`s, the server keeps those that name the searched card, and the browser groups a card's offers into sections and picks its "best price". Shops differ in what one listing is: a printing with several offers at different prices (Nerdik, CartOn), or a seller's single offer (MTGin, Magic Swamp). Shop search is fuzzy, and some listings aren't playable copies of the card at all (Art Series). The summary total buys copies from the cheapest offer up, each within its stock (`cheapestCopies`, see AGENTS.md → Prices).

## Decisions

### 1. One result per offer, not per printing

The total fills from the cheapest offer up to its stock, so each price must come with its own stock. A printing's offers at different prices are separate results: Nerdik's `offers` (`parseNerdik`), Magic Swamp's sellers, each linked to its own listing `/mtg/listing/<id>` (`parseMagicswamp`), as MTGin's API already gives them, and Mana Vault's when asked with `offers: true` (its default answer merges a printing's offers in one finish, condition and language into a "from" row). CartOn and Mana Vault are the exception in one direction only: their offers alike in finish, language, condition and price are merged into one result with their stock added up (`mergeAlike` in `parse-helpers.ts`, called by `parseCarton` and `parseManavault`), so no two results share the printing's URL and a price for the same kind of copy.
Where: `src/server/shops/nerdik/nerdik-parser.ts`, `src/server/shops/magicswamp/magicswamp-parser.ts`, `src/server/shops/carton/carton-parser.ts`, `src/server/shops/manavault/manavault-parser.ts`.

### 2. Keep only offers whose name contains the searched name

Shops' searches are fuzzy ("sol ring" also finds "Soldier of the Grey Host"). The server keeps an offer only when its `normalize`d name contains the `normalize`d query. This is a substring test, not exact matching, so "School Daze" for "Daze" and Art Series cards still come through; the browser sorts them into groups (decision 3).
Where: `CardSearchService.snapshot` in `src/server/search/card-search-service.ts`.

### 3. Group a card's offers, and price it from the first group that has offers

`splitMatches` sorts each card's offers into exact matches, auctions, traders, other (fuzzy) matches and Art Series, each sorted by price (traders by USD). The card's "best price" and "from" price use the first non-empty group of exact → other → Art Series (`pricing`). So a fuzzy match ("School Daze" for "Daze") or a cheap Art Series card never beats the real card, but a search that only finds those still shows a price. Auctions and traders' offers never price a card (AGENTS.md → Prices).
Where: `splitMatches` in `src/lib/results.ts`; the section order in `src/components/search/card-section.tsx`.

An offer is an exact match when its name is the card's, or a face of it is: shops list a double-faced card by either face or its whole name. A face can have another card's name, though: "Emeritus of Woe // Demonic Tutor" isn't Demonic Tutor, and once counted as it, it took the best price and the totals (a real case: 20 ₴ for "Joined Researchers // Secret Rendezvous" against Secret Rendezvous' own 215 ₴). So when the resolver placed the name, the result carries the whole card's name (`SearchResult.fullName`), and every face an offer lists must be one of that card's. The faces are compared, not the whole names, because shops repeat some ("Swamp // Swamp", "Scavenger Regent // Exude Toxin // Scavenger Regent"). Without `fullName`, when nothing placed the name, either face still counts. Such another card's offer stays under other matches.
Where: `isExactMatch` in `src/shared/matching.ts`; also used by the card watches (`inStock`) and the statistics (`summarize`).

### 4. Art Series cards are a group of their own, out of pricing unless nothing else is found

Art Series cards are collectible art cards, not playable copies, but their names contain the card's name and they are often cheaper. They're recognised by the parser's `artSeries` flag (set from the set name, `isArtSeriesSet`) or by "Art Series" in the listed name.
Where: `isArtSeries` and `ART_SERIES` in `src/shared/matching.ts`.

### 5. The "best price" badge needs a competitor

The badge marks the cheapest offers of `pricing`, and only when `pricing` has two or more priced offers: a lone offer has nothing to beat. Auctions, traders and the groups that don't set the price aren't competitors.
Where: `best` in `splitMatches`, `src/lib/results.ts`.

### 6. An offer's React key is built from its details, not its URL

The URL alone isn't unique: Nerdik lists one printing's offers at different prices, and CartOn its offers of different conditions or languages, all at the printing's URL; a trader's offers all share their Telegram link. The key is URL, price, foil, language and condition, plus the list, name and printing for traders' offers.
Where: `offerKey` in `src/lib/results.ts`.

## Consequences

- A new shop's parser should emit one result per offer with its own price and stock; merging offers with different prices would make the total wrong.
- If a parser starts emitting offers that differ in a detail `offerKey` doesn't include, add it to the key, or React will mix up rows.
- The substring filter drops listings whose names don't contain the query (e.g. a shop's localised name); exact matching and grouping happen later, in the browser.
- Changing the `pricing` fallback order changes what "best price", "from" and the badge show; the summary total and the order planner use exact matches only, whatever the fallback.
