# 0004. Request input limits

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

The server takes JSON from anonymous clients on `/api/search` and `/api/click`, and from signed-in traders on `/api/lists` and `/api/admin/*`. Every searched name may reach shops whose APIs have budgets shared by all users (see AGENTS.md, Traps), and scanners probe the API with junk. The per-client rate and pending limits themselves are in AGENTS.md (Per-client limits); this record covers the size and shape checks around them.

## Decisions

### 1. Bodies are measured while they're read, not by their Content-Length

A chunked body has no Content-Length, and a client can send one that lies. `readText` rejects a too-large Content-Length up front, then counts bytes as it reads and cancels the stream once past the cap, answering `null`. Where: `src/server/http/read-body.ts` (`readText`, `readJson`).

### 2. A global body cap well above real requests, and a smaller cap per route

Bun's default `maxRequestBodySize` is 128 MB. It's set to 1 MB (4 MB since ADR 0022, for the chats' bot's snapshot; the routes below still cap themselves): a search of 100 names is about 15 KB, other bodies a few KB. Routes that read through `readText` / `readJson` cap their own bodies much lower: a click is a few short fields, so 1 KB (`MAX_CLICK_BYTES`); lists' and moderation bodies 2 KB (`MAX_BODY_BYTES`). Where: `src/index.ts` (`maxRequestBodySize`), `src/server/search/click-route.ts`, `src/server/lists/lists-route.ts`, `src/server/lists/admin-route.ts`.

### 3. Names that can't be cards are never searched

`isSearchableName` drops a name before it reaches name resolution or the shops when it is:

- longer than `MAX_NAME_LENGTH` (150; the longest card name is 141 characters, "Our Market Research Shows That Players Like Really Long Card Names…"),
- holding any of `{}<>$=`, which no card name uses but injection probes do (`{"$ne": null}`, `<machineKey …>`),
- empty after `normalize` (`"!!!"` would otherwise match every listing).

A dropped name gets an empty result at once. The reason is cost: in a batched API, a name the shop rejects makes the whole batch fail, and `Batcher` spends extra requests halving it to isolate the bad one. Where: `src/server/search/searchable-name.ts` (`isSearchableName`, `NOT_IN_NAMES`), which searches (`search-route.ts`) and card watches (`watches-route.ts`) both check.

### 4. The 100-card cap counts every entry sent, searchable or not

`MAX_CARDS_PER_REQUEST` (100) is checked against the raw `cards` array before unsearchable names are dropped, and over it the request is a 400. Skipped names cost no rate tokens, so counting after skipping would let a request be any length. Where: `src/server/search/search-route.ts` (`searchHandler`).

### 5. The pending-cards check runs before rate tokens are taken

A request turned away for having too many cards pending (`MAX_PENDING_CARDS`) must not also spend the client's tokens in `SEARCH_BUCKETS`. Where: `src/server/search/search-route.ts` (`searchHandler`).

### 6. The browser caps a search at the server's request size

`MAX_SEARCH_CARDS` is `MAX_CARDS_PER_REQUEST` (100, in `src/shared/search-request.ts`, which the server and the browser both import). A shared link fills in the list and searches it on opening, so without a cap whoever writes the link decides how much work the opener's browser starts against the shops; the cap also covers lists typed or pasted in. The form says how many cards one search holds. Where: `src/hooks/use-card-search.ts` (`MAX_SEARCH_CARDS`), `src/components/search/card-list-form.tsx`.

### 7. Unknown API paths answer a JSON 404

`/*` serves the single-page app, so without a `/api/*` route a mistyped API path would get the page with a 200. The catch-all answers `{"error":"Not found"}` with 404, so the mistake fails loudly. Where: `src/index.ts` (`routes['/api/*']`).

## Consequences

- The browser's search size and request size both follow `MAX_CARDS_PER_REQUEST` in `src/shared/search-request.ts`, so changing it changes all three.
- `MAX_NAME_LENGTH` must stay above the longest real card name; recheck it when a set adds a longer one.
- `MAX_CARDS_PER_REQUEST × MAX_NAME_LENGTH` (about 15 KB) is also what bounds the search span's `search.cards` attribute (ADR 0005).
- The search route caps its body at `MAX_SEARCH_BYTES` (64 KB: 100 names of 150 characters at 4 UTF-8 bytes, plus JSON) and answers 413 past it. It reads through `readText`, not `readJson`, so a body sent without a JSON content type (`curl -d`) still works.
- A new route that reads a body should go through `readText` / `readJson` with a cap sized to what the frontend sends.
