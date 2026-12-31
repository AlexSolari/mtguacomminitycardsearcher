# 0012. Frontend state and URLs

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

The frontend is a React 19 app with a search page, the order planner, a trader's `/lists` and the moderators' `/admin`. A search costs requests to every shop (AGENTS.md → Scraping etiquette), so the browser avoids searching again for anything it can do with the results it has. Searches should be shareable as links, and results pages can hold hundreds of offers and images.

## Decisions

### 1. A search lives in the query string

So it can be shared: one `q` per card, in list order, with the count in front when more than one copy is wanted (`?q=Fatal+Push&q=2+Consider&q=Opt`). Hand-typed links often skip the repeated `q=` (`?q=Fatal Push&Consider&Opt`), so a parameter with no value counts as a card too.
Where: `searchQuery`, `cardListFromQuery` in `src/lib/search-url.ts`.

### 2. The order planner is a view of the search page, marked by `#plan`

A page of its own would have to search again. With the hash, Back returns to the results, and a shared `?q=…#plan` link opens on the plan. Closing the plan undoes the history entry opening it added (`history.back()`); on a link that opened on the plan, there's no such entry, so it replaces the URL without the hash instead.

A new search writes only the current history entry, so the other one, with or without the hash, may still hold the search before it. Going there with Back, Forward or the view switch searches nothing, so the page writes the search on screen into the entry it arrives at (_added 2026-12-31_). Otherwise the address, once shared or reloaded, would give another list.
Where: `usePlanView` in `src/hooks/use-plan-view.ts`, `useSearchAddress` in `src/hooks/use-search-address.ts`.

### 3. Filters run in the browser, on the results already received

Finish, language and shop filters (`filterResult`) never search again. A filtered result is cached per result object and filters, so memoised components and `splitMatches`' cache keep working (AGENTS.md → Traps, stable `SearchResult` objects). Hidden shops' errors and pending searches are dropped too, so there's no "check manually" tile for a shop the user hid.
Where: `src/lib/filters.ts`.

### 4. Filters store what's hidden, not what's shown

So a shop added later, or a language a later search finds first, shows by default. Saved filters that don't parse fall back to no filter (`parseFilters`).
Where: `OfferFilters` in `src/lib/filters.ts`; stored in localStorage by `src/hooks/use-offer-filters.ts`.

### 5. An offer that doesn't state a detail passes the filter on it

Kartoteka and traders' lists give no language, and several shops leave `foil` out on regular cards. Unknown counts as non-foil and as any language; hiding those offers would drop whole shops from a filtered search without saying why.
Where: `offerPasses` in `src/lib/filters.ts`.

### 6. A trader's list changes apply to the latest state

Each change to `/lists` updates the state with a functional update, not the state it started from, so requests that finish out of order can't undo each other (two deletes in a row mustn't bring the first list back).
Where: `useAccountData` in `src/hooks/use-account-data.ts`, which `useMyLists` and `useMyWatches` build on.

### 7. An expired session (401) reloads the page; nothing else does

On `/lists`, `/watches` and `/admin`, a 401 reloads the page, which then offers to sign in again. Other failures are the server's and show as an error. Only a 401: on a 403, `/me` would still say "moderator", and the reload would loop.
Where: `reloadIfSignedOut` in `src/lib/api-error.ts`, which every account, lists and watches request goes through when it fails.

### 8. A search from the URL starts a tick after mount, cancelled on cleanup

In development StrictMode mounts, unmounts and remounts, and unmounting aborts a running search (`useCardSearch`), so only the final mount may start it.
Where: the start-up effect in `src/pages/search-page.tsx`.

### 9. Deck files are turned into card-list text for the paste parser

Each card of a `.dek` or CSV file becomes a "4 Lightning Bolt" line for `parseCardList`, which dedupes (main and sideboard add up) and applies the same cleanup as a pasted list. Text exports go to `parseCardList` as they are.
Where: `line`, `fromDek`, `fromCsv` in `src/lib/deckfile.ts`.

### 10. A minimal CSV row parser, no library

`splitCsvRow` handles separators, quoted fields and `""` escapes, splitting rows on line breaks first. The separator is the comma, semicolon or tab that gives the header row a name column (`separatorOf`): Excel writes semicolons under Ukrainian settings. Multi-line cells aren't supported; deck exports don't have them.
Where: `splitCsvRow` in `src/lib/deckfile.ts`.

### 11. Images load near the viewport through one shared observer, not `loading='lazy'`

Chrome's native lazy loading starts 1250–2500 px early, which on a results page means nearly every image loads at once. `watchNearViewport` calls back once an element is within `NEAR_VIEWPORT_MARGIN` (500 px). One `IntersectionObserver` serves every element, since a page can hold hundreds of images. Without `IntersectionObserver`, the callback runs at once.
Where: `src/lib/near-viewport.ts`.

### 12. Only the cards that failed are searched again

Added 2026-12-31. Once a search has finished, "Спробувати ще раз" beside the failures (in the summary and the order plan) sends only the cards with an error, by a shop that isn't hidden or of their whole request. The server caches the shops that answered for 30 minutes and never a failure, so the retry reaches only the shops that failed. While it runs, and if it fails too, a card keeps the offers it had: only a shop's new answer replaces that shop's offers. A retry is part of the search on screen, so a new search aborts it, and it keeps the statistics' `fromStats` mark (ADR 0016).
There's no automatic retry: a shop that timed out is likely still struggling, and its circuit breaker holds for a minute.
Where: `src/lib/retry.ts`, `retry` in `src/hooks/use-card-search.ts`.

## Consequences

- Changing the query-string format breaks shared links; keep reading the old forms.
- Anything that can be done on the results in hand (filtering, planning) should stay in the browser rather than trigger a new search.
- New filter dimensions should also store the hidden values, and let offers that don't state the detail through.
- New state updates in `useMyLists` (or similar hooks with concurrent requests) should be functional updates.
- Only a 401 may trigger a reload; any other status that reloads into the same state loops.
- A CSV export with multi-line cells would be misread; if one appears, the row splitter needs to work over the whole text.
