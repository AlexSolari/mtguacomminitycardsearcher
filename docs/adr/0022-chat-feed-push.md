# 0022. The chats' bot pushes its feed to the site

Status: Accepted, 2026-12-21. Replaces ADR 0015 §3 (how the feed reaches the site) and the loading part of ADR 0020 §1.

## Context

The trade chats' bot kept a snapshot of what it found (`lists`, `offers`, `unclear`) in a file served at `chz.name`, and `ChatListLoader` fetched it at start and hourly. That put the site's freshness at up to an hour behind the bot, and made the site track the feed's outages: a failure counter, a warning, an error after six in a row, a "feed is back" line. The bot's host goes offline in power outages; the site has no way to know, and nothing to do about it but wait.

## Decisions

### 1. The bot sends the snapshot: `POST /api/chat-feed`

`ChatFeedIngest` (`src/server/lists/chat-feed-ingest.ts`) takes what `ChatListLoader` read; `chatFeedHandler` (`chat-feed-route.ts`) is the route. The payload is the feed as before plus `generatedAt` (ms) and an optional `force`. It is still a whole snapshot, not a delta: lists only accumulate (ADR 0015) and a replayed snapshot is a no-op (`reposted`), and the channels' offers are replaced as a whole (ADR 0020), so the bot needs no outbox, and an outage on either side costs nothing: the next push carries everything.

`CHATLISTS_API_KEY` now authenticates the bot to the site, in `X-API-Key`, compared through a hash with `timingSafeEqual`. A wrong or missing key gets a 404, so the route doesn't show itself. Without the key the route is a 404 for everyone and the import is off. Every request counts against the client's limit (`CHAT_FEED_BUCKETS`), wrong keys too.

The answers: 202 (taken), 200 `{ignored: 'stale'}`, 400 (`invalid` or `future-date`) and 413 (the bot doesn't retry these), 409 (wipe guard), 429 (honour `Retry-After`).

### 2. Lists are imported at once; channels are placed after the answer

A snapshot's lists are imported before the route answers. Its channels' card names may need Scryfall, within its rate limit, so the route answers 202 and a single-flight queue places them. A snapshot that arrives meanwhile replaces any still waiting; only the newest is worth applying. A snapshot whose names Scryfall couldn't be asked about replaces nothing, as before; the bot's next push (at most an hour away) tries again.

Names only Scryfall's fuzzy search might know are looked up one by one (`oneByOne`, ADR 0001 §4), half a second or more each, so a snapshot with many of them takes a while to show but isn't refused by the lookup queue. Until 2026-12-31 they went all at once: past about 11, the rest came back unavailable and the whole snapshot was dropped.

### 3. Only a newer snapshot counts

A snapshot whose `generatedAt` isn't newer than the last one taken is ignored (`stale`, answered 200, so the bot stops retrying): a retry that arrives after its successor mustn't bring back posts the owner has since deleted. The watermark is in memory; after a restart the next push sets it. It moves only once the lists are imported, so when an import fails, the bot's retry of the same snapshot is taken.

A snapshot dated more than `MAX_CLOCK_AHEAD_MS` (5 minutes) ahead of the site's clock is refused (400 `future-date`, a `logger.error`), `force` or not: taking it would make every later snapshot stale, answered 200, until the site restarts or its date has passed. The bot's clock has to be put right.

### 4. A wipe is refused unless forced

A channel's stock is replaced as a whole, so a bot whose parser broke would empty it with an empty `offers`. `findWipe` (`src/server/lists/wipe-guard.ts`) refuses a snapshot that would lose over half of:

- **one channel's offers**, when it has `WIPE_GUARD_MIN` (10) or more stored;
- **all channels' offers together**, when they have as many between them, so several small channels can't empty at once. A channel's new offers don't make up for another's lost ones;
- **the moderators' picks**, when there are `PICK_GUARD_MIN` (3) or more. A pick is lost when its post is no longer unclear with the same caption, unless the bot now reads an offer from that post. Offers come back with the next good snapshot, but picks don't, hence the lower minimum; one or two may go, since a picked card that sells takes its post with it.

A rejected channel's offers are never stored, so they count for nothing in a snapshot either.

The snapshot is refused as a whole, its lists too, and `generatedAt` isn't consumed. The 409 (`wipe-guard`) and a `logger.error` say what would be lost (`lost`: `offers` or `picks`), the channel (null when it isn't one channel), and how many are stored and incoming. The bot sets `"force": true` only when its operator says so (`bun feed-push.ts --force`), and it overrides every check. A snapshot with no `offers` or `unclear` replaces nothing, so nothing is checked.

Until 2026-12-31 the guard compared only the totals of all channels, so a bigger channel, even a rejected one, could hide one that had emptied, and picks weren't checked.

### 5. The body cap

A snapshot's worst case is about 2 MB (500 lists, 2000 offers, 500 captions of up to 1000 characters), so `maxRequestBodySize` is 4 MB (`MAX_CHAT_FEED_BYTES`, up from 1 MB; ADR 0004 §2). Every other body route reads through `readText` / `readJson` with a cap of its own, so they are unaffected. The bot cuts its snapshot to the site's caps before sending, so it's never over.

## Consequences

- No hourly load, no `ShopClient` to a third-party host, no failure counter on the site. A bot that is down shows as silence; the site's data stays as it was.
- Lists reach review within about a minute of a post, not within the hour.
- Migration: the pull loader is removed in the same change, so deploy the site first and then switch the bot. Between the two the site takes nothing new (what it has stays); the bot's first push catches it up, as it carries everything.
- A channel that really sells over half of 10 or more offers between two snapshots is refused too, and nothing from the bot gets in, lists included, until its operator checks the channel named in the error and pushes with `--force`.
- A leaked key lets someone add lists to the review queue (reviewed like any other) and replace channel offers (within the wipe guard). Rotate `CHATLISTS_API_KEY` on both sides if it leaks.
