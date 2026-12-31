# 0016. Search statistics: what was searched and opened, never who

Status: Accepted, 2026-12-13. Amended by ADR 0018: the statistics are their own page (`/stats`) for every signed-in user, and the trending table is replaced by the top cards' searches day by day.

## Context

Searches and offer clicks went only to logs and spans (ADR 0005), so how far back they went depended on Railway's log retention and the tracing backend's. The owner wanted a lasting history, and an `/admin` tab with two answers from it: the most searched cards, and the cards no shop stocks.

The site has no cookie for anonymous visitors and needs no consent banner, because nothing about a visitor is stored (AGENTS.md, Logging). Any history has to keep it that way.

## Decisions

### 1. Raw rows in SQLite, saying what and never who

Migration 6 adds two tables. `searches` has a row per finished card search: time, Scryfall's name (`properName`; rows from before 2027 may have it as typed) and its `name_key`, the typed name when it was corrected, whether the name was placed as a card, and what the search found (shops with an exact fixed-price offer, traders' offers, failed shops, the cheapest exact price). `clicks` has a row per opened offer: time, shop, card and its `name_key` (so the tab can count each card's clicks), group, view, best price, price.

No row holds an IP, user agent, `visitor.id`, user id or Telegram id, and no row links a search to the other cards of the same request: a whole list with a timestamp is close to a fingerprint. Raw rows rather than daily counts, so later questions can be asked of past data.

Where: `StatsStore` in `src/server/stats/stats-store.ts`, fed by the `record` hooks of `searchHandler` and `clickHandler`.

### 2. A visitor's searches for a card count once a day

The search page sends the whole list again on every edit, so one person refining a 60-card list would count each card a dozen times. `StatsStore` keeps the day's (`visitor.id`, `name_key`) pairs in memory and saves only the first. Visitor ids change at midnight UTC (`VisitorIds`), so the set starts over then; it's never written anywhere. A restart forgets it, so on a deploy day a few searches count twice.

A search counts as "searches" in the tab, but it really is "visitors searching it, a day at a time".

### 3. Which searches count

- Only finished ones: an aborted search's shops may not all have answered, so it's not saved, and the visitor's next search for the card counts instead.
- Only names placed as cards (`known`) show in the tab: a typo nobody could place would otherwise top "nobody stocks". A name searched while Scryfall was paused is saved as unknown and not shown, which costs a little accuracy rather than showing typos.
- "Stocked" means what best price counts: an exact, fixed-price offer at a shop (`summarize`, mirroring `splitMatches`' `exact`). Traders' offers don't count, but are shown.
- A card nobody stocks is one no shop had in any of the period's searches. A search where some shops failed still counts; the tab says so ("не всі магазини відповіли") from the latest search.

### 4. A year's data

Rows older than `KEEP_DAYS` (365) are deleted, at most once a day, when the first row of the day is written. At about 100 searches a day that's a few MB. The tab offers 7, 30, 90 and 365 days, and shows each card's searches and the offers opened for it in the period. Each table shows its top `STATS_ROWS` (50) cards and says so ("Топ 50 з 650") when there are more; its Excel download fetches all of them (`GET /api/admin/stats/:table`), since a year has thousands of cards, too many for one page but not for a spreadsheet.

Its daily charts count searches and clicks per Kyiv calendar day (`StatsStore.daily`), for the period's days ending today. SQLite has no time zones, so the query counts rows per UTC hour and the server folds the hours into Kyiv days; Kyiv's offset is always whole hours, so no hour straddles two days. That's at most 8,760 rows a year, rather than reading every row. The period's days are calendar days, so the charts start at the first full day, a few hours after the totals' period does.

Its trending cards ("Набирають популярності", `StatsStore.trending`) compare each card's searches in the period with those in the span as long before it. They're ranked by searches gained, not by the ratio, which at our traffic a card going from 1 search to 3 would top, and a card needs `MIN_TRENDING_SEARCHES` (2) in the period. A comparison reaches only as far back as the oldest saved search: when it doesn't reach the earlier span's start, the tab says the gains may be inflated, and when no search is that old, it shows none. The year can never be compared, since rows last a year.

### 5. Saving never breaks a search

A failed insert is a `logger.warn` (`search not recorded`, `click not recorded`); the search streams on and the click still answers 204.

### 6. A weekly digest in Telegram

Every Monday at 09:00 Kyiv time (`DIGEST_CRON`, in-process `Bun.cron`), `WeeklyDigest` sends each moderator the last 7 days: totals, the 10 most searched cards and the 10 no shop had, with a button to the tab. It goes through the one `TelegramBot`, like the moderators' other messages. Ten rows a list keep the longest possible message under Telegram's 4096 characters. A restart at 09:00 can miss a week's digest; it isn't caught up later.

Where: `src/server/stats/weekly-digest.ts`.

## Consequences

- The stats are a guide. Anyone can post clicks (as before), and a script searching from many IPs would count as many visitors.
- A moderator opening a card from the tab runs a search, which counts like any other.
- The tables are in the one database on the instance's volume, like everything else (AGENTS.md, One instance only).
