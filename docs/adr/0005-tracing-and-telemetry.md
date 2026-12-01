# 0005. Tracing and telemetry

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

The server runs on Bun, as one instance on Railway. Traces go to Railway's OTLP receiver and to Sentry; errors go to Sentry from the logger. AGENTS.md already records when tracing starts (`OTEL_EXPORTER_OTLP_ENDPOINT` or `SENTRY_DSN`), that `logger.error` reports to Sentry with at most `SENTRY_EVENTS_PER_MINUTE` events per message, the log format, and that client IPs are never logged. This record covers how the tracing is wired and why, given what Bun, OpenTelemetry and Sentry do and don't support.

## Decisions

### 1. OpenTelemetry's SDK without auto-instrumentations; server spans are made by hand

The auto-instrumentations patch `node:http` and undici, which Bun's server and `fetch` don't use, so none are loaded. The SDK starts from `bun --preload` (the start script), and the routes and `ShopClient` create their own spans. Where: `src/instrumentation.ts`, `src/server/observability/tracing.ts` (`tracer`, `withSpan`).

### 2. Server spans join Railway's edge trace through `traceparent`

Railway's edge adds a W3C `traceparent` header to a traced request. `Bun.serve` has no HTTP hooks for the SDK to read it, so `requestContext(req)` extracts it and the routes start their spans in that context; with no header a span starts a new trace. Where: `src/server/observability/tracing.ts` (`requestContext`), used by `search-route.ts` and `click-route.ts`.

### 3. Every span goes to every configured backend, unsampled

Each backend gets its own `BatchSpanProcessor`: Railway over OTLP http/protobuf (what its receiver expects), Sentry at the project's OTLP endpoint derived from the DSN (`sentryOtlpTraces`). Every span is kept: traffic is low, and the offer-click spans are counts that sampling would skew. Where: `src/instrumentation.ts`, `src/server/observability/sentry-otlp.ts`.

### 4. Environment and release are resource attributes

OTLP has no environment or release of its own. They're set as resource attributes (`deployment.environment.name`, `sentry.environment`, `service.version`), and the same `environment` and `release` go to `Sentry.init`, so traces and errors filter by the same environment. Sentry's OTLP ingestion takes the span's environment from them but not (yet) its release, which only errors carry. Where: `src/instrumentation.ts`.

### 5. Telemetry is flushed on SIGTERM

Spans and Sentry events go out in batches every few seconds, so a redeploy's SIGTERM would drop the last ones. The handler shuts the SDK down and closes Sentry (2 s), then exits itself, since handling the signal replaces the default exit. Where: `src/instrumentation.ts`.

### 6. A caller giving up is not an error

When the request's signal has aborted (closed tab, a new search), `endSpan` records an `aborted` event instead of the exception and error status; otherwise every abandoned search would count toward the error rate. A 5xx status still marks the span as an error. Where: `src/server/observability/tracing.ts` (`endSpan`, `SpanOutcome`).

### 7. Counters on a span are kept beside it

An OpenTelemetry attribute can only be set, not added to, so running totals (cache hits and misses, name corrections) are kept in a `WeakMap` per span and the attribute is set to the new total each time. Where: `src/server/observability/tracing.ts` (`countOnSpan`, `countOnActiveSpan`).

### 8. The search span lasts as long as its stream

Cards are searched inside the NDJSON stream, after the status line has gone out, so the `POST /api/search` span ends when the stream does, not when the `Response` is returned. It's started with `startActiveSpan`, so the stream and everything the search starts (name resolution, shop requests) are its children. Where: `src/server/search/search-route.ts` (`searchHandler`).

### 9. The searched names are one string attribute

`search.cards` holds every searched name joined with `"; "`, not an array attribute, so a Sentry table widget can show it as a column. Unlike the log line (first `LOGGED_NAMES`), it has every name; `MAX_CARDS_PER_REQUEST × MAX_NAME_LENGTH` bounds it at about 15 KB. Where: `src/server/search/search-route.ts`.

### 10. Name corrections are counted by where they came from

A corrected name is logged as `name corrected locally` (the card index) or `name corrected via scryfall`, separate messages so the corrections that still cost a Scryfall request can be counted. The search span also counts them (`search.names_corrected_index`, `search.names_corrected_scryfall`): counting Scryfall's request spans instead would also take in the traders' list prices, lookups that found nothing, and collection requests that place many names at once. Where: `src/server/search/search-route.ts`.

### 11. Error events carry what Sentry would drop, and a down shop isn't reported per card

- Sentry records only an error's name, message and stack, so `reportToSentry` sends a `ShopRequestError`'s other details (`status`, request, content type, body start, cause) as their own context, beside the log record's fields. Where: `src/server/observability/logger.ts` (`reportToSentry`, `errorDetails`).
- A shop whose circuit breaker is open fails every card with `ShopUnavailableError`. That isn't logged per card: `ShopClient` logs once, when it pauses the shop (`shop not responding, pausing its requests`). Where: `src/server/search/card-search-service.ts` (`searchShop`), `src/server/outbound/shop-client.ts`.

### 12. Logging never throws

A record whose fields can't be serialized (a cycle, a BigInt) is still written, with its time, level and message and a `logError` saying why the fields were dropped. Where: `src/server/observability/logger.ts` (`formatJson`).

### 13. One visitor-id salt for searches and clicks

`src/index.ts` creates one `VisitorIds` and gives it to both the search and the click route, so a visitor's searches and clicks carry the same `visitor.id` on their spans.

## Consequences

- Tests use `captureSpans()` (`tests/server/capture-spans.ts`). OpenTelemetry's provider and context manager are process-wide and can be set only once, so the first test file that calls it registers them for every test file after it; elsewhere spans just collect, unread. It uses the context manager NodeSDK uses, so parents link as in production.
- The Sentry exporter also sends any `OTEL_EXPORTER_OTLP_HEADERS`, so a credential for Railway's receiver must not go there. (`@opentelemetry/otlp-exporter-base` merges the environment's headers under the ones an exporter is given; checked in 0.301.)
- Adding a node:http-based auto-instrumentation would do nothing under Bun; new server routes need `requestContext(req)` and their own span.
- A new counter on a span goes through `countOnSpan`, never `setAttribute` with a computed total from elsewhere.
- Every span is billed by Sentry; `CLICK_BUCKETS` limits how many click spans one client can make (AGENTS.md, Per-client limits).
