# 0003. Shop client requests

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

Every request to a shop (and to Scryfall and Telegram) goes through a `ShopClient` (`src/server/outbound/shop-client.ts`): one per searcher, so each shop has its own queue. Its rate limit, timeout, queue cap and circuit breaker are in [AGENTS.md](../../AGENTS.md#architecture-rules). This records how it spaces requests, what its errors carry, and how it traces requests.

## Decisions

### 1. The queue spaces out request starts, in p-queue's strict mode

Only the starts are queued: `waitForSlot` adds an empty task, and the fetch runs outside the queue, so a slow response doesn't hold up the next request's start. The queue allows one start per `intervalMs` with `strict: true`, which counts actual start times in a sliding window, so two requests can't start back to back at a window boundary.
Where: `ShopClient` constructor (`queue`), `waitForSlot`.

### 2. Errors carry the request and the start of the response

A `ShopRequestError` (and `HttpError`, `InvalidJsonError`, `RequestTimeoutError`) carries the URL, method, response content type and the first `MAX_ERROR_BODY` (500) characters of the body: an API's 400, or the HTML page a JSON API served instead, usually says what went wrong. The logger's `serializeError` keeps these fields. The message stays short ("HTTP 429"), since it's shown to users as `SearchError.message`. `fetchJson` parses the body from text rather than with `res.json()`, so a body that isn't JSON can go in the error.
Where: `ShopRequestError`, `bodySnippet`, `fetchJson` in `shop-client.ts`; `serializeError` in `src/server/observability/logger.ts`.

### 3. Each request gets a client span by hand, the query kept out of `url.full`

Bun's fetch isn't auto-instrumented. The span starts before the wait for a slot, since the queue is often most of a request's time and "server busy" happens there; the wait is recorded as `shop.queue_wait_ms`. The query (the card name) goes in `url.query`, not `url.full`: Sentry builds the span's description from `url.full`, and a scrubbed one turns every shop's span into the same "GET [Filtered]". The shops are searched in parallel, so identical descriptions get flagged as an N+1 API call.
Where: `ShopClient.send`.

## Consequences

- A request's time in the queue shows in its span, separate from the shop's response time.
- Error logs show what the shop answered without logging whole pages; anything that reads `err.message` for users gets only the short form.
- Credentials in URLs are masked in spans and errors (`secret`, see AGENTS.md); a new span attribute built from the URL must go through `masked` too.
- Don't put the query back into `url.full`, and don't switch `fetchJson` to `res.json()`.
