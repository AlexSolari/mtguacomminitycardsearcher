# AGENTS.md

Price comparison for Magic: The Gathering singles across Ukrainian online shops.
It's a Bun server that scrapes shop search pages, with a React 19 + Tailwind v4 frontend; the UI text is Ukrainian.
See [README.md](README.md) for what the app does and the request flow.

## Commands

| Task                                                                | Command                                                                             |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Dev server (hot reload, port 3000, `PORT` overrides)                | `bun dev`                                                                           |
| Production server                                                   | `bun start`                                                                         |
| Type-check                                                          | `bun check`                                                                         |
| Format                                                              | `bun run format` (or `bunx prettier --write <files>`)                               |
| Static frontend bundle                                              | `bun run build -- --outdir=<dir>` (defaults to `dist/`, which it **deletes first**) |
| Tests                                                               | `bun test` (offline, ~6 s)                                                          |
| Coverage (fails under 95% lines / 90% functions in any file)        | `bun run test:coverage`                                                             |
| Refresh the parser fixtures from the real shops                     | `bun scripts/update-fixtures.ts` (~12 requests)                                     |
| Re-render the link preview image (`src/og-image.png`, needs Chrome) | `bun scripts/render-og-image.ts`                                                    |
| Refresh the card name index (`src/server/scryfall/card-names.json`) | `bun scripts/update-card-names.ts [oracle-cards.json]` (after each set release)     |

**Type-check baseline:** zero errors. `bun dev`, `bun run build`, `bun run test` and `bun run test:coverage` run `bun check` first and stop on any type error.
TypeScript isn't a dependency: don't use `bunx tsc`, which fetches an unrelated npm package named `tsc`.

**CI** (`.github/workflows/ci.yml`) runs `bun run test:coverage` and `prettier --check .` on every push and pull request, on Linux and without any API keys, so tests must not need `.env`.
It pins Bun to the version in `bun.lock`; change both together.

**Tests** live in `tests/`, mirroring `src/` (`src/server/outbound/shop-client.ts` → `tests/server/outbound/shop-client.test.ts`), import with `@/`, and never touch the real shops.

- **Parsers** run against saved shop pages in `tests/fixtures/`, checked by snapshots.
  A parser change that alters output fails its snapshot. If the change is intended, review the diff and run `bun test --update-snapshots`.
  When a shop redesigns, refresh the fixtures, fix the parser, then update the snapshots.
  Prettier ignores `tests/fixtures/` and `__snapshots__/`, so formatting never rewrites them.
- **Fixtures hold no personal data:** `update-fixtures.ts` keeps only the fields the parsers read (via `pick`), dropping sellers, bidders, descriptions and cart reservations (PayToWin, MTGin, Magic Swamp, Citadel, Mana Vault, Magic World; CartOn's GraphQL query asks for no seller fields). Traders' lists keep only the list: MTGGoldfish's deck field, ManaBox's island cut down to the fields `parseManabox` reads, and Moxfield's deck cut down to its name, edit date and boards, each row to the fields `parseMoxfield` reads (no owner or authors), and Crawlora's MTGGoldfish deck cut down to each row's quantity, section and card id, name and set. Keep it that way for any new source.
- **Database tests** open `openDatabase(':memory:')`, a fresh migrated database per test; its migration logs a line, so tests that assert on logs clear them after opening it.
  CartOn's, Nerdik's, MTGin's, Magic World's and Crawlora's (MTGGoldfish's lists) fixtures need `CARTON_API_KEY` / `NERDIK_API_KEY` / `MTGIN_API_KEY` / `MWSHOP_API_KEY` / `CRAWLORA_API_KEY` in `.env`; without a key that fixture is left as it is.
- **New code:** add tests for it at the mirrored path in `tests/`. For a new shop, add its page to `update-fixtures.ts`, a test file at the parser's mirrored path (`tests/server/shops/<shop>/<shop>-parser.test.ts`, using `tests/server/parser-fixtures.ts`) and one at the searcher's (`tests/server/shops/<shop>/<shop>-card-searcher.test.ts`, using `tests/server/shops/fake-client.ts`).
- **Server:** for an end-to-end check, start it on a spare port (`PORT=3917 bun src/index.ts`) and `curl -X POST localhost:3917/api/search -d '{"cards":["Sol Ring"]}'`.
  This hits the real shops, so keep it to a handful of requests.
- **Component tests** (`tests/components/`, `tests/pages/`, `tests/hooks/`) render with Testing Library in happy-dom. A file calls `useDom()` (`tests/dom.ts`) at its top; the server's tests get no DOM. `bunfig.toml` preloads `tests/dom.ts`, which loads react-dom with a DOM before any test file runs: loaded without one, react-dom sees a text field's changes only on key presses.
    - fake the API with `fakeFetch()` (`tests/fake-fetch.ts`), which records each request's method, URL and JSON body; `streamed()` is an NDJSON response the test writes to line by line, as `/api/search` streams
    - query by role, label and text, as a user finds things, not by class names; both result views are rendered, so an offer's text shows twice
    - pass `{ document }` to `userEvent.setup()`: it finds none on its own here
    - they cover what users do on a page, not every line, so `src/components/`, `src/pages/`, `src/hooks/` and `lib/account-api.ts` are left out of the coverage threshold. Keep pure browser logic in `src/lib/`, where it counts
- **UI:** the tests don't check layout, styling or the two themes. Say so when a change hasn't been checked in a browser.

## Code style

- **Formatting:** Prettier (`.prettierrc`): single quotes (JSX too), 4-space indent, no trailing commas. Run it on files you touch.
- **Comments:**
    - match the surrounding density: a short comment above anything non-obvious, explaining _why_
    - parsers show the markup they expect, as an example in the comment
    - no comments that just restate the code
    - a decision's full reasoning goes in an ADR in [docs/adr/](docs/adr/README.md), not a long comment; a comment at the line it guards keeps the short version and ends with `(ADR NNNN)`. A new decision gets a new ADR; AGENTS.md keeps the rules every change must follow
- **UI text is Ukrainian; code and comments are English.**
    - counts go through `plural(n, FORMS)` in `src/shared/i18n.ts`; never hand-write "карт/карти"
    - add new plural forms there
- **Imports:** `@/` = `src/`. Import anything in `src/` through `@/`, never `./` or `../`, so a file can move without breaking its imports (only `tests/` and `scripts/` reach their own helpers relatively). In type-only imports, use `import type`; `verbatimModuleSyntax` is on.
- **Files:** kebab-case file names. Each folder holds one kind of file, or one feature's files (a shop, the traders' lists); the root of `src/` keeps only the entry points (`index.ts` server, `index.html` / `frontend.tsx` / `index.css` browser, `instrumentation.ts`) and assets.
    - `src/shared/`: code both the server and the browser import (see Architecture rules)
    - browser: a page per path in `src/pages/` (`frontend.tsx` picks one), components in `src/components/`, a folder per page (`search/`, `lists/` for /lists and /admin, `watches/` for /watches, `stats/` for /stats), `layout/` for the page frame and the root for those used across pages (shadcn primitives in `src/components/ui/`), hooks in `src/hooks/`, all other browser logic in `src/lib/` (how prices and dates read in `lib/format.ts`), the shadcn base stylesheet in `src/styles/`
    - server, in `src/server/`: `search/` (search and click routes, the search pipeline), `scryfall/` (name resolving and the Scryfall client), `shops/` (a folder per shop: its parser and searcher), `outbound/` (requests we send: `ShopClient`, circuit breaker, batching, budgets), `http/` (requests we receive: client ids, per-client limits, body reading, JSON answers), `observability/` (logs, spans, visitor counts), `auth/` (sign-in, sessions, the user store), `db/` (the connection and migrations), `lists/` (traders' lists: their routes, store, refresh, search, notifications and the chats' feed), `watches/` (card watches: their routes, store, checker and Telegram messages), `stats/` (search statistics: their store, their route and the moderators' weekly digest), `telegram/` (the bot both features write through: sending, quiet hours, HTML escaping), `nbu/` (the NBU's dollar rate and its route), `support/` (the donation card's and link's route), `time/` (Kyiv's clock)
    - a store lives with the feature that owns its tables (`lists/list-store.ts`, `auth/user-store.ts`), so `db/` depends on nothing but the logger
    - a new file goes in the folder of its kind; if none fits, add a folder rather than leaving it loose in `src/` or `src/server/`
    - tests in `tests/`, at the mirrored path
- **Switches** (one of a few choices in a row) go through `Segments` (`src/components/segments.tsx`): real radio buttons, so the arrow keys and screen readers work. When a focused control goes away (the list folding, the order plan opening), move the focus to what took its place.
- **Icons:** lucide-react, except brand logos. lucide is removing those, so they're inline SVGs in `components/icons.tsx`.
- **Light and dark themes:** colours must work in both. Use the theme tokens (`text-primary`, `bg-card`, …), which `src/index.css` defines for each; give a hard-coded colour a `dark:` variant (`text-emerald-700 dark:text-emerald-400`).
  Overlays on card images (`bg-black/70 text-white`) are the exception: the image is behind them in both themes.
  The theme choice logic is in `src/lib/theme.ts`, and the inline script in `src/index.html` repeats it before first paint; change both together.

## Architecture rules

- **`src/shared/` is imported by both the server and the browser**, so it must not import anything server-only (nor browser-only). A limit or value both sides need is defined there once, never copied by hand into the other side:
    - `shops.ts`: the shop registry (`ShopId`, `SHOP_INFO`, `SHOP_IDS`, `manualSearchUrl`)
    - `search-result.ts`: the API types (`CardResult`, `SearchResult`, `SearchError`), types only
    - `search-request.ts`: the search request's body (`SearchRequest`), `FIRST_REQUEST_CARDS` and `MAX_CARDS_PER_REQUEST`
    - `account.ts`: the account and lists API types (`AuthState`, `MyList`, `ModeratedList`, `ModeratedChannel`, error codes) and the limits both sides check (`MIN_USD_RATE`, `MAX_USD_RATE`, `MAX_SEARCH_RESULTS`)
    - `matching.ts`: name matching (`normalize`, `isExactMatch`, `isArtSeries`) and Scryfall's exact-name query (`exactNameQuery`)
    - `watches.ts`: the card watches API types (`Watch`, `MyWatches`, error codes) and their limits (`MAX_WATCHES_PER_USER`, `WATCH_DAYS`, `CHECK_EVERY_HOURS`, `MAX_WATCH_PRICE`)
    - `stats.ts`: the search statistics API types (`SearchStats`, `CardStat`, `DayStat`) and their periods (`STATS_PERIODS`)
    - `nbu-rate.ts`: `GET /api/usd-rate`'s answer (`NbuUsdRate`), the NBU's dollar rate for the mixed order
    - `support.ts`: `GET /api/support`'s answer (`SupportInfo`), the bank card and link donations go to
    - `i18n.ts`: Ukrainian plural forms (the browser's counts, and the moderators' Telegram notifications)
- **Parsers** are pure: string/JSON in, `CardResult[]` out, no fetching.
  A shop's parser is `src/server/shops/<shop>/<shop>-parser.ts`, whether it reads a JSON API or scrapes HTML.
  Shared helpers (`decodeEntities`, `toPrice`, `toStock`, `abs`, `languageCode`, `finishLabel`, `mergeAlike`) live in `shops/parse-helpers.ts`. Read every stock count through `toStock`, as prices through `toPrice`.
  Parsers that resolve relative links take a `base` argument (the searcher passes `client.baseUrl`); don't hardcode the shop's URL.
- **Searchers** (`src/server/shops/<shop>/<shop>-card-searcher.ts`, beside the shop's parser) decide which URLs to fetch and call the parsers.
  They **must** fetch through their own `ShopClient` (created in the constructor with the shop's base URL), never `fetch` directly; it provides the shop's rate limit, timeout, queue cap and circuit breaker (after 3 timeouts, dropped connections or 502/503/504 in a row, the shop's requests fail at once for 60 s; `src/server/outbound/circuit-breaker.ts`).
  Build URLs with `client.url(path, params)`. The client refuses URLs on other hosts.
  Scrapers pass every parser result through `warnIfEmpty`: an empty parse is how a shop redesign shows up, so it's logged.
  API searchers don't: an empty API response just means nothing is in stock.
  Pass `search()`'s `signal` to every client call (`{ signal }`), so abandoned searches leave the shop's queue.
  An optional follow-up request that falls back on failure goes through `warnFallback` in its `catch`, never a silent catch, and the searcher answers with `partialResults(…)`: the answer isn't cached, and card watches don't take what's missing for sold.
  Prefer a page or API that lists every offer at once (Mana Vault's `/api/v1/prices`, CartOn's GraphQL) over fetching each printing's page.
- **Wiring:** searchers are registered in `src/index.ts`, each shop's wrapped in `CachedCardSearcher`. `MwsinglesCardSearcher` and `TraderListSearcher` are the exceptions: they read what's already here (Magic World's synced inventory, see Traps; the database, see Traders' lists).
  The `/api/search` handler lives in `src/server/search/search-route.ts` (input checks, per-client limits at each shop (`ShopLimits`), NDJSON streaming: a `SearchUpdate` line per card each time a shop finishes), so it's tested without starting a server.
  `/api/click` (`src/server/search/click-route.ts`) records which offer a user opened (the frontend sends it with `reportClick` in `src/lib/report-click.ts`) as an `offer click` span.
  Both save to `StatsStore` (`src/server/stats/`, ADR 0016) through their `record` hooks, for the `/stats` page, which every signed-in user sees (ADR 0018; `GET /api/stats`, each table's top 50, each period kept for 5 minutes, since its queries hold up the server; `GET /api/stats/:table` gives a table's every row, for its Excel download): each finished card search (once a day per visitor and card) and each click. A search the page opened (`from=stats` in its link, `fromStats` in `SearchRequest`) isn't saved, so browsing the statistics doesn't move them; keep that for any link from them to a search. The trend chart draws every card in some Kyiv day's top `TREND_CARDS` by searches (or by clicks, by a toggle), a line each per day, counted like `daily` (ADR 0021). `WeeklyDigest` sends the moderators the week's figures in Telegram on Mondays at 09:00 Kyiv time.
- **Per-client limits:** both routes answer 429 with `Retry-After` past a client's limit: cards searched over time (`SEARCH_BUCKETS`) and cards still pending (`MAX_PENDING_CARDS`) for search, clicks over time (`CLICK_BUCKETS`) for click. Importing a list into the search is limited too (`LIST_IMPORT_BUCKETS`), and so are the new names a user adds to `/watches` (`WATCH_BUCKETS`, per user, not per client). Sign-in's callback is limited (`SIGN_IN_BUCKETS`, counted just before the token exchange with Telegram), and sends a client past it back to `/lists?login=busy`. All go through `RateLimiter` (`src/server/http/rate-limiter.ts`).
  A client is its IP, or its /64 for IPv6 (`clientKey` in `src/server/http/client-id.ts`), since one customer holds the whole /64.
  `logger.error` reports at most `SENTRY_EVENTS_PER_MINUTE` Sentry events per message; the rest are only logged.
- **One instance only:** the shop rate limits, the result cache, the per-client limiters, MTGin's batching, Magic World's inventory, the card watch checker's queue and the chat feed's stale check and channel queue all live in process memory, and the traders' database and Magic World's saved snapshot are files on the instance's volume.
  A second replica would double the request rate to every shop, split MTGin's and Mana Vault's 60-a-minute budgets and Magic World's 12 inventory downloads an hour, order the chats' feed's snapshots by one memory only, and have a database of its own. Don't scale horizontally without moving those to shared state first.
- **Logging:** server code logs through `logger` in `src/server/observability/logger.ts`, never `console.*`.
    - the message is a fixed string, and everything that varies goes in fields: `logger.warn('parser found nothing', { shop, url })`
    - pass errors as a field (`error: err`); the logger serializes them
    - production writes JSON lines to stdout in Railway's structured format (`message`, `level`, every other key a filterable attribute); elsewhere it writes one readable line. `LOG_LEVEL` and `LOG_FORMAT` override this
    - `logger.error` also reports to Sentry when it's configured (see Tracing)
    - tests call `captureLogs()` from `tests/server/capture-logs.ts` and assert on the records, not on `console`
    - never log client IPs. To count unique visitors, use `VisitorIds` (`src/server/observability/visitor-id.ts`): a daily-salted hash that's never stored. Don't add a cookie or a localStorage id; that would need a consent banner
    - the saved searches and clicks (`searches`, `clicks`) say what, never who: no IP, user agent, visitor id or user in a row, nor which cards were searched together (ADR 0016)
    - the one cookie is the sign-in session of traders and card watchers (`session`, plus `tg_login` while signing in): set only when someone signs in, so it's strictly necessary and needs no banner. Anonymous visitors still get none
    - never log users' Telegram ids, usernames or names, nor put them in spans: log `user`, the database id
- **Prices:**
    - `price` is in UAH, or `null` when unknown; never `0` for "unknown"
    - set `fromPrice` when the price is the cheapest of several offers
    - auctions set `auction`, and their price never counts toward best price or totals
    - the summary total uses exact matches only, times the list quantity, within stock (`cheapestCopies` in `src/lib/results.ts`)
    - sale channels' offers have `price: null` and the post's UAH price in `askingUah`; they're their own group (`splitMatches().channels`) and never count toward best price or totals
    - traders' offers have `price: null` and carry Scryfall's USD price in `usdPrice` (`approxPrice` when it isn't for that exact printing); they're their own group (`splitMatches().traders`) and never count toward best price or totals
    - a trader can set an exchange rate (UAH per USD) for all their lists and override it per list; the offer then carries `usdRate`, and `sellerUah` in `src/lib/results.ts` gives the UAH price shown. It's still a guide: `price` stays `null`, and the group stays out of best price and totals, sorted by `usdPrice`
    - the "Порядок" switch only reorders: shops first (default), players first, or "Разом", one list by UAH where players without a rate are priced at the NBU's official rate (`NbuRate` in `src/server/nbu/`, one request a Kyiv day, `GET /api/usd-rate`). Best price, totals and the order plan stay the shops' in every order (ADR 0023)

- **Tracing:** `bun start` preloads `src/instrumentation.ts`, which starts OpenTelemetry only when `OTEL_EXPORTER_OTLP_ENDPOINT` (Railway) or `SENTRY_DSN` is set; otherwise the spans in the code (`tracer` in `src/server/observability/tracing.ts`) are no-ops, so dev and tests are unaffected.
  Tests assert on spans with `tests/server/capture-spans.ts`.
- **Secrets:** MTGin, CartOn, Nerdik and Magic World need `MTGIN_API_KEY`, `CARTON_API_KEY`, `NERDIK_API_KEY` and `MWSHOP_API_KEY` (Bun loads `.env`). Without one, that shop fails every search with an error rather than silently finding nothing.
  Donations need `DONATE_CARD_NUMBER` (a bank card's number), `DONATE_LINK` (a bank's https transfer link) or both, which `GET /api/support` makes public; an invalid one counts as unset, and without either the footer link doesn't show. The line under the results offers only the link, and doesn't show without it. Never log them.
  Traders' sign-in needs `TELEGRAM_CLIENT_ID` and `TELEGRAM_CLIENT_SECRET` (see Traders' lists); without them it's off and the rest of the site works.
  Moderators' notifications, their weekly digest and card watch alerts need `TELEGRAM_BOT_TOKEN`, the bot's API token (not the Login Widget's secret); without it they're off, and watches are stored but not checked.
  Lists from chats need `CHATLISTS_API_KEY`, the key the chat bot sends when it pushes its feed (ADR 0022); without it the route is a 404 and they aren't imported.
  MTGGoldfish lists need `CRAWLORA_API_KEY` (ADR 0019); without it they're read from MTGGoldfish's proxy printer, which its Cloudflare challenge refuses.

### Traders' lists

Traders sign in with Telegram, add their MTGGoldfish, ManaBox or Moxfield lists on `/lists`, and moderators approve them on `/admin`. Approved lists' cards show in search under "Гравці".
Anyone can also paste a list's link into the search's card list: `POST /api/import-list` (`lists/list-import-route.ts`, no session) reads it through the same `ListReader` and answers its cards with their counts, which replace the link's line (`useListImport`); nothing is stored.

- **Storage:** `bun:sqlite` at `DB_PATH` (default `data/cardsearcher.db`, gitignored; on Railway, a file on a volume). `src/server/db/database.ts` holds the schema as numbered migrations (`MIGRATIONS`, tracked in `user_version`): add a new one, never edit a shipped one. Tables are STRICT, with foreign keys on, so deleting a user deletes their sessions, lists and cards. A table whose ids reach the browser or a job has `AUTOINCREMENT`, so a deleted row's id is never given out again (ADR 0006).
- **Sign-in** (`src/server/auth/`): Telegram's OpenID Connect, code flow with PKCE, done by the server. The ID token is verified against Telegram's JWKS. Sessions are a random token in an HttpOnly cookie; the database keeps its sha256 only. Accounts without a username are turned away: buyers couldn't contact them. Only users made from a chat post may have none (ADR 0024).
  `/api/auth/login?next=` returns there after signing in (`returnPage`), but only to `/lists`, `/watches`, `/stats` or the search (`/`, from its results' "Увійти") with their query, so our sign-in can't send anyone to another site; without it, `/lists`. A failed sign-in returns to that page with `?login=<reason>` in place of its query (`useLoginFailure`); the search keeps its query, so its results come back.
  Moderators are the Telegram ids in `ADMIN_TELEGRAM_IDS` (comma-separated). The redirect URL is `PUBLIC_URL` (else `https://$RAILWAY_PUBLIC_DOMAIN`, else `http://localhost:$PORT`) plus `/api/auth/callback`, and must be registered in @BotFather → Login Widget exactly.
- **Routes:** `/api/auth/*` (`auth-route.ts`: sign-in, `me`, logout, account deletion) `/api/lists` (`lists-route.ts`: a trader's lists, up to `MAX_LISTS_PER_USER`) and `/api/admin/*` (`admin-route.ts`: moderation, search over lists and sellers (`?q=`, filtered in code since SQLite's `LIKE` doesn't lower-case Cyrillic), and bans). Both go through `sessionGuard` (`auth/signed-in.ts`). Writes take JSON only (`readJson`), which with the SameSite=Lax cookie keeps other sites from sending them.
- **Reading lists** (`src/server/lists/`): `list-link.ts` parses the links traders paste; the parsers in `lists/parsers/` follow the shop parsers' rules (pure, markup in the comment, snapshot-tested). MTGGoldfish's deck pages, and since December 2026 its proxy printer (`/proxies/new?id=`) too, are behind a Cloudflare challenge, so with `CRAWLORA_API_KEY` its lists are read through Crawlora's hosted API (`crawloraRoute` in `list-reader.ts`, `parsers/crawlora-mtggoldfish.ts`, ADR 0019); without the key, from the proxy printer, which fails while the challenge is on. See the exception under Scraping etiquette.
  Moxfield's are read from its JSON API (`api2.moxfield.com/v3/decks/all/<id>`; v2 merges a card's printings into one row); see the exception under Scraping etiquette.
  `ListRefresher` runs in the server process and reads lists one at a time, through `ListReader`'s `ShopClient`s (one request per 5 s per source). Scheduled reads happen **only at night**, 02:00–06:59 Kyiv time, when traffic is lowest (`night-schedule.ts`): an in-process `Bun.cron` checks every 5 minutes through the window, and each list has its own slot in it (from its id), so lists spread over the night. After a good read the next is the list's slot the following night. A failure keeps the old cards, stores a `ListRefreshError` the owner sees, and retries after 1, 2, 4… hours, then daily; a retry that would land in the day waits for the list's slot.
  Approving a list and a moderator's refresh (`/admin`) read those lists at once, whatever the hour (`run(ids)`), and nothing else. Banned users' lists are never read, neither at night nor on request, until the ban is lifted.
  `ListPrices` prices rows without one from Scryfall's `/cards/collection` (USD for the row's finish), cached 20 hours in `card_prices`, through the name resolver's collection client so both stay within Scryfall's limit.
  MTGGoldfish's promos (`[PRM-MSC]`, `[PRM-PRE]`…) name a group, not a set, so each is a `/cards/search` of its own on the same client: `pickPromo` takes the printing whose set name or promo types match the row's `<…>` and the group ("Store Championship" → Store Championships), and only when exactly one does; otherwise the row is priced by name, as `≈`.
- **Notifications:** when a submission adds lists, `AdminNotifier` (`src/server/lists/admin-notifier.ts`, wired through `listsHandlers`' `onSubmitted`) sends each moderator one Telegram message from the bot: the trader, the lists' links, the queue's size and a button to `/admin`. Silent 23:00–07:59 Kyiv time. After a message about a trader, lists they submit within `COOLDOWN_MS` are held and go in one message when it ends, so adding lists one at a time (or a script looping) doesn't flood the moderators. It never fails or delays the submission; a failure is a `logger.warn`.
  A moderator gets them only after pressing Start in the bot. Both moderators' and watchers' messages go through one `TelegramBot` (`src/server/telegram/telegram-bot.ts`), created in `src/index.ts`, so they share one queue. The token is in the API's URL path, so its `ShopClient` gets it as `secret`, which masks it in spans and errors; any credential in a URL goes that way.
- **Search:** `TraderListSearcher` (`src/server/lists/trader-list-searcher.ts`) reads the database: no `ShopClient` and no `CachedCardSearcher`, so a list shows as soon as it's read. Its offers' `url` is the trader's Telegram; `seller` carries the list.
- **Lists from chats** (ADR 0015, 0022): the sale lists a separate bot found in Telegram trade chats (public ones, and the private ones the bot's owner chose, ADR 0024) reach the site by the bot's push, `POST /api/chat-feed` (`chat-feed-route.ts`, `X-API-Key: $CHATLISTS_API_KEY` checked with `timingSafeEqual`, a wrong key a 404; without the key the route is off). The body is the bot's whole snapshot, `{generatedAt, lists, offers, unclear, force?}`, up to `MAX_CHAT_FEED_BYTES` (4 MB, which is also the server's `maxRequestBodySize`; every other body route caps itself lower). `ChatFeedIngest` (`chat-feed-ingest.ts`) imports the lists before it answers 202 and queues the channels (below); a snapshot not newer than the last (`generatedAt`) is ignored as `stale`, and one dated over 5 minutes ahead is refused (400 `future-date`). Lists only add, so a replayed snapshot is harmless and an outage removes nothing. Moderators get one message per snapshot that added lists. Each poster becomes a user with `joined_at` null, made from their Telegram id, so their first sign-in makes the lists theirs; a poster who has signed in gets new lists under their account (ADR 0025). The lists wait for review like any other.
    - Until the poster signs in, a list shows and is read only for `CHAT_LIST_DAYS` after its latest post (`LIVE` in `list-store.ts`; keep it in every query that reaches search or the refresher), and search marks it "з чату". A new list whose post is already older isn't imported (`expired`).
    - Deleting a list records it in `deleted_lists`, and imports skip it unless its post is newer (ADR 0025).
    - Deleting an account records the Telegram id in `import_optouts`, which imports skip. Never import anything from the bot beyond `ChatList`'s fields (the feed's).
    - A poster may have no username, and a post may be a private chat's (`t.me/c/…`, open only for its members): their offers open the post, and the site names them by their name (`telegramHandle`) where `@username` would go (ADR 0024).
    - The site reads only the bot's feed, never its database, which holds people's messages and names. A local copy (`data/bot.sqlite`) stays out of the server and out of git (`data/` is ignored).
- **Offers from public Telegram channels** (ADR 0020): the same snapshot has `offers` (one card per post of a public sale channel, with its UAH price) and `unclear` (posts the bot couldn't split; their captions are shown to moderators, look-only). `ChatFeedIngest` places each name through the name resolver (`CardIndex`, then Scryfall; one nothing places becomes unclear, `name-not-found`) and `ChannelStore` (`src/server/lists/channel-store.ts`) **replaces** the channel's rows on each good snapshot, so a post the owner deleted leaves search, one snapshot at a time (a newer one replaces a waiting one). A snapshot without them, or whose names Scryfall couldn't be asked about, replaces nothing, and one that would lose over half of a channel's offers (from `WIPE_GUARD_MIN`, 10), of all channels' together, or of the moderators' picks (from `PICK_GUARD_MIN`, 3) is refused whole with a 409 unless it sets `force` (`wipe-guard.ts`, ADR 0022). A channel seen for the first time is `pending`; moderators approve or reject it as a whole on `/admin` ("Канали", `channels-route.ts`), and only approved channels reach search.
    - A moderator can pick the card of an unclear post (card, quantity, price; the name is placed through the resolver). The pick is in `channel_picks`, which `replaceAll` doesn't empty, so reloads keep it while the post is unclear with the same caption, price, quantity and finish, and drop it with the post.
    - `TraderListSearcher` also reads them: `shop: 'traders'`, `price: null`, `askingUah` the post's price, `seller.fromChannel`. They're their own group (`splitMatches().channels`, "Канали"), by asking price, and like traders' offers they never count toward best price or totals. Card watches skip them.

### Card watches

A signed-in user lists cards on `/watches` (a search's 🔔 links there with `?add=<card>`; its "Стежити за всіма" with an `add` per card no shop has, which `/watches` offers to add at once, cut to fit `MAX_NEXT_LENGTH` for sign-in), and the bot writes to them in Telegram when one turns up in stock (ADR 0014). The same accounts as traders'; moderators' "Користувачі" tab shows both, with a badge counting each user's watched cards.

- **Storage and routes:** `watches` table, one row per user and card (`name_key`); `WatchStore` (`src/server/watches/watch-store.ts`). `/api/watches` (`watches-route.ts`) resolves the typed name like a search and stores Scryfall's name and full name, refusing names nothing could place (`unknown-card`); adding a card again sets its price and renews it. `POST /api/watches/test` sends a test message, so a user knows they've pressed Start in the bot. `POST /api/watches/import` reads a list from a link `/lists` takes and answers its cards (each once, no basic lands) for the user to pick; it goes through the traders' `ListReader`, one instance in `src/index.ts`, so each source keeps one client and one rate limit, and a user may import once per `IMPORT_EVERY_MS`. Moderators see every user's watches on `/admin`'s "Стеження" tab (`GET /api/admin/watches`, also in `watches-route.ts`), can remove any (`DELETE /api/admin/watches/:id`) and ban their owners (the sellers' ban), with the distinct live cards against what the checker can search (`CHECK_CAPACITY`).
- **Checking:** `WatchChecker` (`watch-checker.ts`) runs on in-process `Bun.cron` every 10 minutes and searches up to `CARDS_PER_RUN` cards not checked for `CHECK_EVERY_HOURS`, through `CardSearchService` with one card at a time at each scraped shop. Each pass with cards to check is a `watch check` span (cards, users told and refused, the shop for Magic World's), with its searches and messages under it. Don't speed it up or widen it without redoing the request numbers in ADR 0014: every check reaches the shops.
  Magic World's in-memory stock is checked for every watched card after each new snapshot (`MwsinglesInventory.onUpdate` → `checkShop`), at no cost. Both kinds of pass share one queue.
- **What's news:** exact matches at a fixed price within the watch's limit; traders' offers only without a limit. A watch's `seen` keeps the offers its owner was told of, by `offerKey` (without the price); only keys missing from it are announced, and a failed shop's are kept. Its `stock` keeps every price the last check found, by the same key, whether or not the message arrived; `/watches` shows from it whether the card is in stock now (`found`, `fromPrice`, counted against the current limit). One message per user per pass (`WatchNotifier`, silent at night); if Telegram refuses it, the offers wait for the next check.

### Adding a shop

1. **Shop info:** add its id to `ShopId` and an entry to `SHOP_INFO` in `src/shared/shops.ts` (`label`, `homepage`, `icon`; `searchUrl` if the shop may answer our server 403 and the user should get a link to search it by hand, see `manualSearchUrl`).
2. **Parser:** write `src/server/shops/<shop>/<shop>-parser.ts`, from the shop's JSON API if it has one, else its HTML. Start with a comment showing the markup or JSON shape it reads.
    - Fill the optional `CardResult` fields the shop exposes: foil, language, stock, condition, old price.
    - Drop out-of-stock items unless the shop only lists in-stock ones.
3. **Searcher:** write `src/server/shops/<shop>/<shop>-card-searcher.ts`, following an existing one.
4. **Register it:** add it to the list in `src/index.ts`.
5. **Check:** add the shop's page to `scripts/update-fixtures.ts`, `tests/server/shops/<shop>/<shop>-parser.test.ts` and `tests/server/shops/<shop>/<shop>-card-searcher.test.ts`, then run one live search.

## Traps (each of these has bitten before)

- **Name matching goes through `normalize`:** it lower-cases, strips diacritics and expands `æ`.
  Use `isExactMatch` / `normalize` for every name comparison, never raw string equality.
  "Æther Vial" vs "Aether Vial" and "Lim-Dûl" vs "Lim-Dul" both depend on it.
  Give `isExactMatch` the whole card's name (`fullName`) wherever it's known: a face can have another card's name ("Emeritus of Woe // Demonic Tutor" isn't Demonic Tutor), and without it that offer takes the best price (ADR 0010).
  Ask shops for a card, and store its name, through `properName(name, fullName)` (ADR 0001): the resolver keeps the typed spelling when it's the card's already ("!!!sol ring???", "Lorien Revealed"), and MTGin and CartOn find accented cards only with their accents.
- **Every price goes through `toPrice`:** it gives `null` for anything unknown, including 0. Don't use `Number(...)` alone or a bare `typeof` check: they turn `null` or `""` into 0, or let a listed 0 through, and 0 ₴ wins best price.
  It reads JSON numbers and decimal strings (`"183.00"`), not formatted text (`"1 234 ₴"`). Only Kartoteka's old prices come that way; its parser strips them to a decimal string first.
- **MTGin batches its searches:** the API key allows 60 requests a minute, shared by every user. `GinCardSearcher` sends concurrent searches as one request (up to 100 cards), one request at a time, at most one a second. Don't turn it back into a request per card.
  Nerdik's, Mana Vault's and Magic Swamp's batch APIs are batched the same way, and CartOn's GraphQL queries too (see below); all five go through `Batcher` (`src/server/outbound/batcher.ts`).
- **Magic Swamp's `names[]` takes at most 100 names, and past that answers as if nothing were in stock** (a 200, not an error), so `MAX_BATCH` must stay at 100. It matches whole names ignoring case, and a split or double-faced card only by its full name (searched by `fullName`, like Nerdik). Its answer is one list of printings for the whole batch, paged by 100, which the searcher sorts back to each name by `normalize(card_name)`.
- **Magic World is a synced inventory, not a search:** its partner API gives the whole stock as one snapshot (`GET /api/partner/v1/inventory`, `X-API-Key`), allowing **12 requests an hour per key, 304s included**. `MwsinglesInventory` (`src/server/shops/mwsingles/mwsingles-inventory.ts`) downloads it about hourly (at `X-Next-Refresh-At` plus up to 5 minutes), sends the saved ETag back as `If-None-Match`, and searches read it in memory (ADR 0013).
    - Only a whole, valid 200 replaces the inventory (`snapshotOffers` checks `schema_version` and `offer_count`); a 304, an error or a cut-off download keeps it. An empty `offers` is an empty shop.
    - Retries back off 5, 10, 20, 40 minutes, then hourly, or wait out a longer `Retry-After`; a 401 is a `logger.error` (the shop must replace the key). Keep every path within the 12 an hour.
    - The snapshot, its ETag and the next time are saved beside `DB_PATH` (`mwsingles-inventory.json`, written to a temp file and renamed). A restart or a `bun dev` reload loads it and doesn't ask until it's due; deleting the file costs a download.
    - Don't use the partner API's list review (`POST /list/review`): 10 requests a minute, one at a time, and only a preview of each card's offers. Don't go back to the public `/api/list/review` with a session either.
    - Tokens are left out (`isCardOffer`). Each `stock_id` is its own result; `language` is the card's, `image_language` only the scan's. Links are the offer's `product_url`.
- **Mana Vault's price API allows 60 requests a minute per IP, with no key**, shared by every user ([docs](https://manavaultstore.com/api/docs)).
    - The minute is a fixed window that starts at the API's first request after the last one ended (not at :00, not rolling). `WindowBudget` (`src/server/outbound/window-budget.ts`) mirrors it: requests go out at once until 55 are spent, then wait for the next window.
    - Our window is timed from when its first request _settles_, which is always after the API received it, plus a second. Timing it from the send could end ours before theirs. The 55 (not 60) covers a request that straddles two windows.
    - `POST /api/v1/prices` takes up to 50 names, and every 10 names count as one request. `ManavaultCardSearcher` sends batches of up to 50 and charges each `ceil(names / 10)`.
    - Mana Vault is a marketplace. The searcher sends `offers: true`, for a row per seller's offer with its own price and stock; without it, a printing's offers in one finish, condition and language come as one "from" row with their stock added up, and the total prices every copy at the cheapest. Rows name no seller.
    - A 429 spends the rest of the window (`exhaust()`): the API has counted more than we have, e.g. another client on our IP.
    - A name the API rejects (under 2 letters) gets an `error` in its own answer rather than failing the batch; the searcher fails only that card.
- **CartOn's GraphQL API allows 120 requests a minute per key**, shared by every user, and refuses any query scoring over 500 (`products`' and `offers`' `first` must also be 1–50).
    - The client spaces requests 500 ms apart, which can't exceed 120 a minute; don't lower it.
    - The score multiplies: each product's fields count `first` times, and inside a product's `offers(first: O)` everything, `nodes` and `pageInfo` included, counts O times more. `complexity()` in `carton-card-searcher.ts` computes it; update it before adding a field.
    - The score counts the whole query, aliases included (two 486-point pages were refused as 972), so lookups are batched as aliases up to 500 points: `Batcher` weighs each by `complexity()`. A search's first page is small (3 products × 3 offers, 80 points, six cards to a request), since most cards have a few printings in stock at most; next pages (405) and full offer lists (486) join later batches.
    - A refused query comes back as a 200 with `errors`, not an HTTP error; `send()` turns it into a `ShopRequestError` for every lookup in it. An error whose `path` names one alias fails only that lookup.
    - `search` matches anywhere in the name and has no exact-match option, so short names ("Opt") take a few pages; exact matching is done in our code. There's no product-by-id query: a printing's full offers are searched again by its name within its set (`expansionSlug`).
- **Scryfall (name lookups) allows 2 requests a second on `/cards/named` and `/cards/collection`** ([rate limits](https://scryfall.com/docs/api/rate-limits)), shared by every user.
    - Most names never reach it: `CardIndex` (`src/server/scryfall/card-index.ts`) looks them up first in `src/server/scryfall/card-names.json`, built from Scryfall's oracle-cards bulk file. It answers only when exactly one card fits (exact name, the start of each word, a typo or two, or pieces of two or more words) and leaves the rest to the API: names in another language, ambiguous ones, and cards newer than the file. Refresh the file after each set release.
    - The index is the resolver's fourth argument; tests about the API leave it out.
    - `ScryfallNameResolver` keeps a client per endpoint, each spacing requests 500 ms apart. Don't lower it: a 429 limits access for 30 s, and ignoring 429s can get the app banned.
    - After a 429 every lookup stops for 60 s (`RATE_LIMIT_PAUSE_MS`) and names are searched as typed.
    - A search's first 2 cards come in a request of their own, marked `urgent: true` (`FIRST_REQUEST_CARDS` in `src/shared/search-request.ts`): they are looked up by fuzzy name while the rest go in one collection request, and batched shops send them without waiting for the batch window. The server makes at most `FIRST_REQUEST_CARDS` of a marked request's cards urgent. A list of up to `SMALL_LIST_CARDS` (4, in `src/lib/search-requests.ts`) goes in one request, not urgent: it's all on screen at once.
    - Tests must give the resolver fakes for both clients (its first and third arguments), or it calls the real API.
    - The collection client is created in `src/index.ts` (`scryfallClient()`, `src/server/scryfall/scryfall-client.ts`) and shared with the traders' list prices (`ListPrices`), which pause between their own requests so lookups don't queue behind them. Don't give either its own client: two queues would double the rate.
    - `/cards/collection` finds a double-faced or split card by one face's name, never by the whole "A // B" (`{"name":"Fire // Ice"}` comes back in `not_found`). Ask by the front face.
    - `/cards/collection` refuses the whole request (400) for one set code outside 3–6 characters, so `ListPrices` sends only codes that fit (`SCRYFALL_SET`) and asks for the rest by name; a refused request fails the list's refresh. MTGGoldfish writes old sets by their MTGO code (`7E`, `UZ`) and The List as `PLIST`: its parser turns them into Scryfall's (`SCRYFALL_SETS` in `parsers/mtggoldfish.ts`).
- **Nerdik's batch API matches only a card's full name:** "Bonecrusher Giant // Stomp" finds it, "Bonecrusher Giant" finds nothing.
  The name resolver gives shops the front face, so searchers also get `fullName` (Scryfall's name for the whole card) as the third argument of `search()`; `NerdikCardSearcher` searches by it.
  `CachedCardSearcher` keys on both names.
- **Two Bun versions:** `bun-plugin-tailwind` pulls a project-local Bun into `node_modules` (1.4.4 today), and `bun run <script>` (`bun dev`, `bun start`, `bun run test:coverage`) uses it.
  A bare `bun …` uses the global install, which may be older. Behaviour and coverage numbers can differ between them; when in doubt, go through a script.
- **Crawlora allows 5 requests a minute, 500 a day and 2,000 a month per key** (ADR 0019), shared by the nightly refresh, approvals, moderators' refreshes and both imports. Every call goes through `CrawloraClient` (`src/server/lists/crawlora-client.ts`): 12.5 s apart, and counted in the database by `ApiQuota` as it's sent (`ShopClient`'s `onStart`); a spent quota fails the list as `unavailable` without a request. Never call Crawlora around it.
    - Imports get at most 300 a day and 1,000 a month of it (`CRAWLORA_IMPORT_QUOTA`), so they can't starve the nightly refresh. A new import passes `forImport` to `ListReader.read`.
    - The count is per database, but the quota is per key: `bun dev` or `update-fixtures.ts` with `CRAWLORA_API_KEY` in `.env` spends production's quota without production counting it.
- **`Bun.serve`'s `idleTimeout` (in `src/index.ts`) must outlast the slowest shop.** The default 10 s dropped streams while Kartoteka was still searching.
- **The result cache is 30 minutes.** When testing parser changes against a running server, restart it, or you'll see cached results.
- **`bun --hot` (`bun dev`) re-runs `src/index.ts` on every change but keeps the old run's timers**, and the server has no `import.meta.hot` to dispose them. Schedule recurring work with in-process `Bun.cron`, which Bun stops before each reload (as the list refresher does); anything on `setInterval` must stop its predecessor itself.
- **`bun dev` reads the approved lists in your local database for real**, each night (and at start, if it starts at night). Seed a scratch `DB_PATH` for experiments rather than approving many lists locally.
  With `TELEGRAM_BOT_TOKEN` set, it also checks your local card watches against the real shops every 10 minutes, and messages their owners; and if it's running on a Monday at 09:00, it sends the moderators a digest of your local statistics, besides production's.
- **On Windows, a backgrounded `bun dev` can report exiting while its `bun --hot` child keeps the port.** After a smoke test, stop whatever listens on the port and check it's free.
- **Frontend performance relies on stable `SearchResult` objects:**
    - `CardSection` is `memo`ized
    - `splitMatches` caches per result object in a `WeakMap`
    - replace results immutably, and never mutate a finished result
- **Single-column grids need `grid-cols-1` (`minmax(0, 1fr)`).** Otherwise the column grows to fit long content, like the collapsed card-list bar, and the whole page overflows.

## Scraping etiquette

- **Request rate:** keep it at or below today's (≥200 ms between requests per shop, the `ShopClient` default; at most 6 cards per client at each scraped shop at once, `CARDS_PER_SHOP` in `src/index.ts`; batched shops take a whole request's list, `MAX_CARDS_PER_REQUEST`, since it goes out in few requests).
- **Bot challenges:** some shop pages sit behind one, like Kartoteka's product pages and Nerdik's site search (we use Nerdik's API instead). Work from the pages that don't, rather than trying to get around the challenge.
- **Live testing:** a few searches at most; don't loop over many cards against the real shops.
- **One exception, Moxfield (temporary):** its firewall answers unapproved clients with a 403, and we get through by sending Postman's User-Agent (`LIST_SOURCES.moxfield.headers` in `list-link.ts`). The owner chose this knowingly, to try Moxfield lists out while asking Moxfield for API access. It covers traders' lists, the lists users import to watch (`/api/watches/import`) and those pasted into the search (`/api/import-list`), all through `ListReader`. Don't copy it for any other site. Once Moxfield grants access, replace the header with the User-Agent they give us; if they refuse, remove Moxfield. If they close the gap first, every Moxfield list fails its refresh as `unavailable`.
- **The other exception, MTGGoldfish through Crawlora:** Crawlora's hosted API reads MTGGoldfish's challenged deck page for us, so it gets around the challenge by proxy. The owner chose this knowingly once the proxy printer was challenged too (ADR 0019). It covers MTGGoldfish lists only, all through `ListReader`; don't route any other site through Crawlora or a service like it.
