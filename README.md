# MTG UA Community Card Searcher

Paste a Magic: The Gathering card list or deck, and the app checks Ukrainian online shops for every card at once.
It shows each card's offers side by side, the best price, and the cheapest total for the whole list (quantities included).

The UI is in Ukrainian.

## Shops

| Shop                | Site                                             |
| ------------------- | ------------------------------------------------ |
| MTGin               | [mtgin.kyiv.ua](https://mtgin.kyiv.ua)           |
| CartOn              | [carton.cards](https://carton.cards)             |
| Mana Vault          | [manavaultstore.com](https://manavaultstore.com) |
| Nerdik              | [nerdik.club](https://nerdik.club)               |
| Kartoteka           | [kartoteka.in.ua](https://kartoteka.in.ua)       |
| PayToWin (auctions) | [paytowin.club](https://paytowin.club)           |
| Magic Swamp         | [magicswamp.com.ua](https://magicswamp.com.ua)   |
| Citadel             | [citadel.kyiv.ua](https://citadel.kyiv.ua)       |
| Magic World         | [mwsingles.com](https://mwsingles.com)           |

MTGin, CartOn, Mana Vault, Nerdik, PayToWin (auctions), Magic Swamp and Magic World are read from their APIs (Magic World's whole stock is synced hourly and searched locally); the other shops (Kartoteka, Citadel) don't offer one, so prices are scraped from their pages.
MTGin's, Nerdik's, Magic Swamp's and Magic World's APIs match card names exactly, so they never contribute fuzzy "other matches".
A shop redesign can break its parser. If one shop stops returning results, that's the likely cause.

## Features

- **Card list input**: plain names (one per line), MTGGoldfish/MTGO text exports, or MTG Arena exports.
  A pasted link to a list on MTGGoldfish, Moxfield or ManaBox is read by the server and replaced by the list's cards (links to other sites are skipped).
  Quantities are kept for the total; set codes, collector numbers, foil markers and section headers are stripped automatically.
- **Deck files**: drop or upload `.txt`, `.dec`, `.dek` (MTGO XML) or `.csv` (Moxfield, Deckbox, spreadsheets).
  Files are read in the browser and are never uploaded.
- **Results per card**:
    - exact matches first, sorted by price, with the best price highlighted
    - auctions, fuzzy "other matches" and Art Series cards in separate groups; the last two are collapsed by default
    - foil, language, condition, discount and stock badges where the shop provides them
- **Grid or table view**, remembered per browser.
- **Filters**: foil or non-foil, and which languages and shops to show (traders' lists among them), remembered per browser. They apply to the results and the summary without searching again.
  An offer that doesn't say its language or finish is kept: Kartoteka and traders' lists give no language, and some shops leave out the foil flag on regular cards.
- **Order plan** ("Розподіл по магазинах", beside tiles and table in the view switch): which shop to buy each card from, among the shops ticked, with the foil and language filters applied. One block per shop with its cards, links and subtotal, and what leaving that shop out would cost.
  Delivery isn't counted yet; instead, a table gives the cheapest plan for each number of shops (every combination is tried), so the trade-off between price and number of orders is visible. Traders who have cards of the list are listed under it, outside the totals.
  It's a view of the search page (`#plan`), so it needs no second search, and Back returns to the results.
- **Summary**: how many cards have an exact match, the number of offers, the cheapest total and what couldn't be checked, with a button that searches only that again.
  The total counts exact matches only, for the quantity in the list, within each shop's stock. Cards with no exact match or too few copies are listed separately.
- Results for each card appear as soon as each shop answers; there's no waiting for the whole list or the slowest shop.
- **Shareable links**: the search is kept in the page's URL (`?q=Fatal+Push&q=2+Consider`), so a link opens the same list and searches it.
- **Not found**: cards that no shop has are listed together.
- **Blocked shops**: when a shop refuses our server (HTTP 403, as Nerdik and Kartoteka do to some server IPs), the card links to that shop's own search to check by hand.
- **Light and dark themes**, following the system setting unless you pick one.
- **Traders' lists**: people who sell cards in Telegram groups sign in with Telegram on `/lists` and add their MTGGoldfish, ManaBox or Moxfield lists: one link, or a whole Telegram post with several (every list linked in it is added).
  Once a moderator approves a list on `/admin`, its cards show under each card as "Гравці", with the seller's Telegram and Scryfall's USD price as a guide; they never count toward best price or the total.
  Lists are read again every night. A trader can delete a list, or their whole account, at any time.
- **Lists from trade chats**: sale lists posted in public Telegram trade chats are imported for review too (from a separate bot that follows the chats). Until the poster signs in, a list shows for 30 days after its latest post, marked "з чату" with a link to the post; signing in with Telegram makes the lists theirs. A moderator removes a poster's lists on request, and later imports skip them.
- **Card watches**: a card that's out of stock has a 🔔 that opens `/watches`, where a user signed in with Telegram lists the cards they're waiting for, with a price limit if they like. The site's bot writes to them in Telegram when one turns up: shops are checked every 4 hours, Magic World with each hourly snapshot. A watch lasts 60 days and can be renewed.

## Running locally

Requires [Bun](https://bun.com) 1.4.3 or newer (for `bun check`, the built-in type checker the scripts run).

```bash
bun install
bun dev        # dev server with hot reload, http://localhost:3000
bun test       # offline test suite; parsers run against saved shop pages
```

Set `PORT` to use another port, e.g. `PORT=4000 bun dev`.

The MTGin, CartOn, Nerdik and Magic World APIs need keys: set `MTGIN_API_KEY`, `CARTON_API_KEY`, `NERDIK_API_KEY` and `MWSHOP_API_KEY`, e.g. in a `.env` file (Bun loads it; it's gitignored).
Without a key, that shop's searches fail with "… is not set" and the other shops still work.
Magic World's API allows 12 inventory downloads an hour per key, so the server saves the last one beside `DB_PATH` (`mwsingles-inventory.json`) and a restart doesn't download it again until it's due; deleting the file costs a download.

Traders' lists are stored in SQLite at `DB_PATH` (default `data/cardsearcher.db`, gitignored), created on first start.
Signing in needs a Telegram bot with Login Widget set up in @BotFather, with `<site URL>/api/auth/callback` as a redirect URI:

| Variable                                       | What                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` | the bot's client ID and secret; without them sign-in is off and the rest of the site works           |
| `ADMIN_TELEGRAM_IDS`                           | comma-separated numeric Telegram ids of the moderators                                               |
| `TELEGRAM_BOT_TOKEN`                           | the bot's API token; the bot messages moderators about new lists, and users about watched cards      |
| `CHATLISTS_API_KEY`                            | the key the trade chats' bot sends when it pushes its feed; without it lists from chats aren't taken |
| `CRAWLORA_API_KEY`                             | Crawlora's key, for MTGGoldfish lists; without it they're read from MTGGoldfish, which refuses       |
| `PUBLIC_URL`                                   | the site's address for the redirect; defaults to Railway's domain, else `http://localhost:$PORT`     |
| `DB_PATH`                                      | the database file; Magic World's saved inventory goes in the same folder                             |

Telegram may not accept a `localhost` redirect; a tunnel (VS Code's port forwarding, for one) gives an `https` address to use as `PUBLIC_URL`.
For the messages, each moderator (and each user watching cards) presses Start in the bot once: a bot can't write to someone who hasn't.
With the token set, `bun dev` checks the watches in the local database against the real shops every 10 minutes.
`bun dev` reads approved lists in the local database from MTGGoldfish, ManaBox and Moxfield, so keep experiments to a few lists.
With `CHATLISTS_API_KEY` set, `POST /api/chat-feed` takes the chats' bot's snapshots (`X-API-Key`), and moderators are messaged when one adds lists for review. Point the bot's `SITE_FEED_URL` at your `bun dev` to try it.

Donations: set `DONATE_CARD_NUMBER` to a bank card's 16 digits, `DONATE_LINK` to a bank's transfer link (https), or both, to show them, publicly, on `/support`; the link is also offered under search results. A mistyped one counts as unset; without either, nothing asks for donations.

### Production

```bash
bun start      # NODE_ENV=production, serves the app and the API
```

`bun start` bundles the frontend on startup, so there's no separate build step.
`bun run build` writes a static frontend bundle to `dist/` if you need one for other hosting; the server doesn't use it.

Tracing is optional: `bun start` sends spans over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (Railway sets it when tracing is on), and to Sentry, along with server errors, when `SENTRY_DSN` is set. With neither, nothing is sent.

## How it works

```
browser ──POST /api/search {cards:[…]}──▶ Bun server
                                               │  the first 2 cards in a request of their own, marked urgent, then the rest (100 per request); up to 4 cards: one request
                                               │  names resolved from a local copy of Scryfall's card names; the rest by its API (the first 2 one by one, the rest in bulk)
                                               ▼
                                     CardSearchService
                                               │  per client and shop: 6 cards at a time, a whole list for batched APIs
                                               │  every shop, in parallel; a failing shop is reported, not fatal
                                               │  streams the card's result (NDJSON) each time a shop finishes
                                               ▼
                         CachedCardSearcher (30 min per shop + card; not Magic World or traders' lists, read locally)
                                               ▼
                         <Shop>CardSearcher ──▶ ShopClient, one per shop (≥200 ms between requests, 15 s timeout, ≤30 s queue)
                                               ▼
                         parser: shop HTML/JSON → CardResult[]
```

- **Rate limiting:** a deck fans out to (cards × shops) requests. Each searcher's own `ShopClient` spaces out its shop's requests so the shops don't rate-limit us (HTTP 429).
  The queues are shared by every user, so a request that would wait more than 30 s fails as "server busy", and each client has at most 6 cards at a time at each shop.
  Each shop goes through a list at its own pace, so a slow shop doesn't hold back the others; the batched APIs (MTGin, Nerdik, Mana Vault, Magic Swamp, CartOn) get the whole list at once.
- **Magic World:** its partner API gives the whole stock as one snapshot, so the server downloads it about hourly (sending its ETag, so an unchanged stock costs no download) and searches read it in memory, sending the shop nothing. Only a whole, valid download replaces the copy.
- **Streaming:** `/api/search` answers in NDJSON, a line per card each time one of its shops finishes, so a slow shop (Kartoteka) doesn't hold back the others; the card shows which shops are still searching.
- **Filtering:** the server keeps only listings whose name contains the searched card. Shop search is fuzzy, so "Sol Ring" also matches "Soldier of the Grey Host".
- **Grouping:** the browser groups the results.
- **Card watches:** a job in the server searches up to 20 watched cards every 10 minutes, each at most every 4 hours and once for all its watchers, one card at a time at each scraped shop, through the same pipeline and cache as searches. Offers it hasn't seen for that watch go to its owner in one Telegram message.
- **Traders' lists:** a job in the server reads each approved list right after approval and then every night, 02:00–07:00 Kyiv time, when traffic is lowest (one request every 5 s per source), prices rows from Scryfall in USD, and stores them in SQLite. Search reads them from there alongside the shops, uncached.
  The lists posted in trade chats come from the chats' bot, which pushes its whole feed to `POST /api/chat-feed`; new ones wait for review. The bot's host has power outages: a push only adds lists, so an outage removes nothing.

## Project layout

```
src/
  index.ts                  Bun server: /api/search, /api/click, sign-in, lists and watches, serves the frontend
  instrumentation.ts        OpenTelemetry / Sentry setup, preloaded by `bun start`
  index.html, frontend.tsx  the browser entry; frontend.tsx picks the page by path
  index.css                 the theme (light and dark tokens) and app-wide styles, over styles/globals.css (shadcn's base)
  shared/                   used by both server and browser
    shops.ts                shop list
    search-result.ts        API result types
    account.ts              sign-in and lists API types
    watches.ts              card watches API types and limits
    matching.ts             card name matching
    i18n.ts                 Ukrainian plural forms
  pages/                    search-page.tsx, lists-page.tsx (traders' lists), admin-page.tsx (moderation),
                            watches-page.tsx (card watches), stats-page.tsx (search statistics),
                            support-page.tsx (donations)
  components/               UI; ui/ holds the shadcn primitives
    search/                 the search page: card-section.tsx renders a card's results, search-summary.tsx the
                            totals, order-planner.tsx the cheapest order; offer-*.tsx the pieces of one offer
    lists/                  the traders' and moderators' pages: their lists, moderation
    watches/                the card watches page: the bot, the form, the watched cards
    stats/                  the statistics page: the tables and the daily charts
    layout/                 header, footer, page frame, theme toggle
    account.tsx, bank-card.tsx, icons.tsx, shop-badge.tsx, transfer-button.tsx  used across pages
  hooks/                    search, deck import, drag-and-drop, filters, theme, account
  lib/                      browser logic
    decklist.ts, deckfile.ts  card list / deck file parsing, with counts
    results.ts              grouping offers per card, best price, the cheapest total
    retry.ts                searching again only the cards whose search failed
    format.ts               prices, dates and countdowns as the UI shows them
    filters.ts              offer filters (shops, foil, language, condition…)
    order-plan.ts           which shops to buy each card from
    search-url.ts           shareable search URLs
    report-click.ts         click reporting
    account-api.ts          the account, lists and watches API client
    usd-rate.ts, theme.ts, near-viewport.ts, utils.ts
  server/
    search/
      search-route.ts       POST /api/search: input checks, per-client limit, NDJSON streaming
      click-route.ts        POST /api/click: records which offer a user opened
      card-search-service.ts  searches all shops for one card
      cached-card-searcher.ts result cache
      card-searcher.ts      the interface each shop's searcher implements
    scryfall/
      name-resolver.ts      resolves each typed name to the card's name: card-index.ts first, then Scryfall's API
      card-index.ts         local card name lookup, from card-names.json (scripts/update-card-names.ts)
      scryfall-client.ts    the API client, shared by name lookups and traders' list prices
    shops/                  one folder per shop (MTGin is gin/)
      <shop>/<shop>-card-searcher.ts  which URLs to fetch
      <shop>/<shop>-parser.ts         turns a response (JSON API or HTML page) into CardResult[]
      mwsingles/mwsingles-inventory.ts  Magic World's hourly stock sync, which its searcher reads
      parse-helpers.ts      shared by the parsers: prices, stock, entities, links, languages, finishes
    outbound/               requests we send
      shop-client.ts        rate-limited fetch with timeout, one per shop
      circuit-breaker.ts    stops calling a shop that keeps failing, for 60 s
      batcher.ts            many cards per request for the batched APIs (MTGin, Nerdik, Mana Vault, Magic Swamp, CartOn)
      split-on-rejection.ts a request rejected for its input, split until only the bad item's fails
      window-budget.ts      Mana Vault's 60-requests-a-minute budget
    http/                   requests we receive: client ids, per-client limits, body reading, JSON answers
    observability/          structured logs, spans, Sentry, unique visitor counts
    auth/                   Telegram sign-in (OpenID Connect), sessions, users (user-store.ts)
    db/                     SQLite: the connection and the schema's migrations
    lists/                  traders' lists: /api/lists (lists-route.ts) and /api/admin (admin-route.ts), links,
                            parsers (MTGGoldfish, ManaBox, Moxfield), storage (list-store.ts), nightly refresh,
                            Scryfall prices, search (trader-list-searcher.ts), moderators' notifications,
                            lists from trade chats (chat-feed-ingest.ts, chat-feed-route.ts), the search's list import
                            (list-import-route.ts: POST /api/import-list)
    watches/                card watches: /api/watches (watches-route.ts), storage (watch-store.ts), the checker
                            (watch-checker.ts) and the bot's messages (watch-notifier.ts)
    stats/                  search statistics: storage (stats-store.ts), /api/stats (stats-route.ts) and the
                            moderators' weekly digest (weekly-digest.ts)
    telegram/               the bot both write through (telegram-bot.ts): sending, quiet hours, HTML escaping
    time/                   Kyiv's clock (kyiv-time.ts), for the night's list reads and the bot's quiet hours
```

## Contributing

Format before committing:

```bash
bun run format
```

Run the tests with `bun run test`; it type-checks first and stops on any type error.

[AGENTS.md](AGENTS.md) covers conventions, the steps for adding a shop, and the known traps in more detail.

## Contact

- Telegram: [@CheeseSolari](https://t.me/CheeseSolari)
- Bugs and suggestions: [GitHub issues](https://github.com/AlexSolari/mtguacomminitycardsearcher/issues)
