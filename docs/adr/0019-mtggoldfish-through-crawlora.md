# 0019. MTGGoldfish lists through Crawlora's hosted API

Status: Accepted, 2026-12-17.

## Context

MTGGoldfish's deck pages (`/deck/<id>`, `/deck/download/<id>`) have long been behind a Cloudflare challenge, so traders' MTGGoldfish lists were read from its proxy printer (`/proxies/new?id=<deck>`), which was prefilled with the deck and wasn't challenged.

In December 2026 the proxy printer got the challenge too: it answers `403` with `cf-mitigated: challenge` from our server and from a home connection alike. Every MTGGoldfish list fails its refresh as `unavailable` (`list refresh failed`, `cause: HTTP 403`), and so do MTGGoldfish links pasted into the search (`/api/import-list`) or imported on `/watches`.

AGENTS.md's scraping etiquette says to work from pages without a challenge rather than get around one. MTGGoldfish has no API, and no page of a deck is left unchallenged.

[Crawlora](https://crawlora.net) sells a hosted MTGGoldfish API (`api.crawlora.net/api/v1/mtggoldfish/*`, key in `x-api-key`), independent of MTGGoldfish. Its `GET /mtggoldfish/deck?id=<deck>&type=paper` answers a deck's rows as JSON: quantity, section, and the card's `card_id`, `name`, `set_code`, `number` and links.

## Decisions

### 1. Read MTGGoldfish lists through Crawlora, a knowing exception

The owner chose to read MTGGoldfish through Crawlora rather than drop MTGGoldfish lists. Crawlora reads the challenged page for us, so this is a way around the challenge, like Moxfield's User-Agent (AGENTS.md, Scraping etiquette): an exception for this one source, not a pattern for others. It's revisited if MTGGoldfish offers access of its own or objects, or if Crawlora's cost or reliability stops being worth it.

### 2. Only with a key; without it, the proxy printer

`ListReader` takes the key (`CRAWLORA_API_KEY`, passed from `src/index.ts`) and then reads MTGGoldfish from Crawlora; without it, from the proxy printer as before, so dev and tests need no account, and the old path works again if MTGGoldfish lifts the challenge. Traders' links, the link shown to buyers and the list's ref (the deck number) don't change: only where the deck is read from.

### 3. The same rows as the proxy printer

`card_id` is MTGGoldfish's own name for the printing (`Name <treatment> [SET] (F)`), the proxy printer's line. `parseCrawloraMtggoldfish` rebuilds each row as that line and reads it with the proxy printer's `goldfishRow`, so treatments, promo groups (`[PRM-…]`) and finishes mean what they did (ADR 0008). A `card_id` that doesn't start with the card's name gives way to `name [set_code]`, without treatment or finish. `number` isn't read: we haven't checked it's Scryfall's collector number.

Checked against a real answer for deck 6906342: its 150 rows, foils (`(F)`), etched foils (`(FE)`), treatments and promo groups included, are the same as the proxy printer's for the deck. The parser test holds both fixtures to that (`crawlora-mtggoldfish-deck.json`, `mtggoldfish-proxies.html`). The answer was read live (`fetched_at` a minute old), not from a cache.

### 4. Pace, quota, timeout and a refused key

Every call to Crawlora goes through `CrawloraClient` (`src/server/lists/crawlora-client.ts`), which `ListReader` takes in place of MTGGoldfish's route. Its plan allows 5 requests a minute, 500 a day and 2,000 a month, for the key, so every caller shares them.

- The minute: its own `ShopClient` starts a request at most every 12.5 s (a rolling minute never holds 6), with a 60 s timeout since it reads MTGGoldfish live.
- The day and month: `ApiQuota` (`src/server/outbound/api-quota.ts`) counts each call in the `api_calls` table just before it's sent (`ShopClient`'s `onStart`), so a call the queue or the circuit breaker refuses, or whose caller gives up while it waits, costs nothing, and a restart or redeploy doesn't hand them back. Its windows are rolling (the last 24 hours, the last 31 days), which stays within the plan however Crawlora counts its own. A call that fails still counts, as Crawlora may count it.
- Imports (a link pasted into the search, which needs no sign-in, or on `/watches`) may use at most 300 calls a day and 1,000 a month of it (`CRAWLORA_IMPORT_QUOTA`), counted beside the plan's under `crawlora-import`. So however many decks people import, the refresher keeps at least 200 a day and 1,000 a month, about 32 lists a night. The import count is its own, rather than a limit on the total: past those 32 lists the refresh alone would reach such a limit, and imports would stop for good.
- A spent quota sends nothing: a `logger.warn` (`crawlora quota spent`, with whose quota, `plan` or `imports`, the window and when room comes back), and the list fails as `unavailable`, so the refresher tries again later.
- Each call is a `logger.info` (`crawlora request`) with the deck and the calls in the day and month so far.

2,000 a month is about 65 a day: the nightly refresh reads every approved MTGGoldfish list once a night, so past about 60 such lists it spends the month before it ends, and imports fail with it.

A 401 or 403 is a `logger.error` naming `CRAWLORA_API_KEY`, never the key: it fails every list until the key is replaced. Crawlora locks an IP out for an hour after a few refused keys (`429`, "Too many failed API-key attempts"); the refresher's backoff and the lists' one-at-a-time reads keep that from snowballing.

## Consequences

- MTGGoldfish lists read again, at Crawlora's price per request: one per MTGGoldfish list a night, plus approvals, moderators' refreshes and imports.
- A Crawlora outage fails MTGGoldfish lists as `unavailable`; their old cards stay, as for any failed refresh.
- Deck numbers go to Crawlora. They're public, and nothing about the trader is sent.
