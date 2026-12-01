# 0013. Magic World: sync the partner inventory, search it locally

Status: Accepted, 2026-12-01.

## Context

Magic World (mwsingles.com) was searched through its public decklist check (`POST /api/list/review`), as a browser would: a session cookie and CSRF token from `/api/session`, up to 100 cards per request, at a rate we assumed (120 a minute) because the shop never stated one.

The shop then gave us a partner API with its own key (`MWSHOP_API_KEY`), read-only, with two endpoints:

- `GET /api/partner/v1/inventory`: every available, priced MTG offer as one snapshot, rebuilt at most hourly and shared by all partners. ETag and `If-None-Match` (304), `X-Snapshot-Checked-At`, `X-Next-Refresh-At`. 12 requests an hour per key, 304s and `HEAD` included.
- `POST /api/partner/v1/list/review`: a decklist matched on demand. 10 requests a minute and one at a time per key, and each card's offers are "a bounded preview"; the shop points to the inventory for all variants.

## Decisions

### 1. Search a synced copy of the inventory, not the shop

`MwsinglesInventory` downloads the snapshot about once an hour and indexes it by `normalize`d name (the full name and each face of a double-faced card). `MwsinglesCardSearcher` reads that index, so a search sends Magic World nothing and needs no `CachedCardSearcher` or batching. It throws until there's an inventory (or without a key), so the shop shows as failed rather than as having nothing.

Results can be up to about an hour old. That's accepted: the shop's checkout checks price and stock again, and the feed is what the shop asks partners to use.

### 2. Don't use the partner list review, nor the public one

The partner list review's budget (10 a minute, one at a time, shared by every user) is below what a busy minute of searches needs, and its offers are a preview, so it would show less than the inventory. The public `/api/list/review` with a browser session is what the partner API replaces; the shop's terms for us are now the partner ones.

### 3. Only a whole, valid snapshot replaces the inventory

A snapshot is all of the shop's stock: an offer missing from it is sold. So a partial one must never replace a good one. A 200 replaces the inventory only after it has been read in full and parsed, and `snapshotOffers` has checked `schema_version` is 1 and `offer_count` matches `offers`. A 304, an HTTP error, an HTML page from the gateway, a dropped connection or a cut-off body all keep the last inventory. An empty `offers` in a valid 200 is an empty shop. The index is built aside and swapped in one assignment, so a search sees the old inventory or the new one.

### 4. Timing: a 5-minute check that asks only when due

An in-process `Bun.cron` job runs every 5 minutes (`TICK`) and asks only once the next time has come. After a 200 or 304 that's `X-Next-Refresh-At` (the shop's snapshot may refresh then; clamped to 30 minutes–2 hours, an hour without it) plus up to 5 random minutes, as the shop asks. After a failure: 5, 10, 20, 40 minutes, then hourly, or a longer `Retry-After`. That's at most 4 requests in the worst hour, within the 12. A 401 is logged as an error (it needs the shop to replace the key) and asked again hourly.

`Bun.cron`, not `setInterval`, because `bun --hot` stops it before each reload (AGENTS.md, Traps).

### 5. Save the snapshot beside the database

The snapshot, its ETag, the time it was checked and the next time are saved as `mwsingles-inventory.json` in `DB_PATH`'s folder, on the instance's volume: written to a temporary file, then renamed over the old one. At start, the server loads it before the first search and asks the shop only when it's due. Without it, every deploy and every `bun dev` reload would spend a request of the 12, and searches would fail until the download finished. A file rather than a table, since it's one document replaced whole and read once at start; a file that can't be read is warned about and replaced by the next download.

### 6. What a result keeps

One result per `stock_id`, never merged by name. `language` is the card's; `image_language` (the scan's) is never read. The finish is kept as given, named in the result when it's neither foil nor non-foil ("Etched"). `price_minor` is kopiyky, read through `toPrice` and only when the offer's currency is UAH. The link is the offer's `product_url` when it's on mwsingles.com, else built from its card and printing ids. Tokens (`is_token`) are left out: a search is for cards.

## Consequences

- No request to Magic World depends on traffic: the shop sees about 24 requests a day, whatever the number of searches.
- Magic World's results don't change within the hour, and a card that sold out since the last snapshot can still show.
- `HttpError` carries the response's headers (for `Retry-After` and a 304's headers); `serializeError` leaves them out of the logs.
- One instance only still holds: a second replica would download the inventory twice and split the 12 an hour.
