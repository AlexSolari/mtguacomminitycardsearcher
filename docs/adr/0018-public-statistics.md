# 0018. Statistics for every signed-in user, the top cards day by day

Status: Accepted, 2026-12-16. Changes who sees ADR 0016's statistics, and replaces its trending table with the top cards' searches day by day. Amended by ADR 0021: the chart draws each day's top cards, not the period's.

## Context

The search statistics (ADR 0016) were a tab on `/admin`, for moderators only. The owner wanted them open to anyone who signs in: buyers and traders alike can use what's searched most, what's gaining searches, and what no shop has.

The rows already say what was searched and never who (ADR 0016, decision 1), so showing the tables to more people reveals nothing about any visitor. Three other things change once many people can see them:

- each card in a table links to a search for it, and that search counted like any other, so browsing the trending table would push its own cards further up
- the owner wanted the trend to show each day of the chosen period against the one before, rather than the period against the one before it. That comparison also depended on searches older than the period, which a new site doesn't have, so for a while every card looked new
- the numbers are now visible to people who might want to move them

## Decisions

### 1. A page of its own, for any session

The statistics are `/stats` (`src/pages/stats-page.tsx`), one of the account pages (`ACCOUNT_PAGES`) for every signed-in user. Signed out, the page offers the sign-in, which comes back to it (`RETURN_PAGES`). The API is `GET /api/stats` and `GET /api/stats/:table`, behind `sessionGuard` without the moderators' flag. The Excel download of a whole table is open to the same users.

`/admin` no longer has the tab. `/admin?tab=stats`, the link in weekly digests already sent, is replaced with `/stats` before the page renders (`src/frontend.tsx`), and new digests link to `/stats`.

A session, not a public page: the tables stay out of search engines and other sites' scrapers, and reading them takes a Telegram account.

### 2. Searches opened from the statistics aren't counted

The page links each card to `/?q=<card>&from=stats` (`statsSearchUrl`). The search page sends that first search with `fromStats: true` (`SearchRequest`), and the search route searches it as usual but doesn't pass it to `record`. The search then writes its own query to the address without the mark, so searching again, editing the list or sharing the link counts as usual.

Clicks on offers from such a search still count: opening a shop's offer is interest in buying, wherever the search came from.

The mark is the client's word, like the rest of the statistics (ADR 0016, Consequences): anyone could send `fromStats` to keep searches out, which takes nothing away from anyone else.

### 3. The top cards, day by day

The trending table ("Набирають популярності") is gone. In its place, "Топ-10 карт за днями" draws the period's `TREND_CARDS` (10) most searched cards, popular's first ten, as a line each of their searches per Kyiv day (`StatsStore.trend`, `SearchStats.trend`). The days are the activity charts' (`daily`), counted the same way, so the two read together, and the chart shows each day against the one before without a table of changes. The period's own searches pick the cards, so it doesn't depend on anything saved before it. A toggle switches the lines to the offers opened for those cards per day: the same cards, so the legend and the picked card stay put; its Excel follows the toggle.

Ten lines are more than colours can tell apart (eight at most, colour-blind readers included), so all are grey but one: the card picked in the legend, at first the most searched, is in the chart's colour, and pointing at a card in the legend shows its line meanwhile. The crosshair's tooltip lists every card's searches that day, most first, so no figure depends on telling colours apart; the section's Excel has them all, a row per day, so the page has no table of them. The plots, this one and the daily charts, are sliders over the days (`role='slider'`), not images: a screen reader passes a slider the arrow keys and reads out its value (`aria-valuetext`: the day and its figures) after each one, while in an image it keeps the keys and reads out nothing inside.

The sections of the page, the two tables and the chart, fold to their title (and the table's count and download); the page keeps them folded while switching periods, not across visits.

An earlier version of this ADR compared the period's two halves instead; it never shipped.

## Consequences

- Anyone signed in can follow demand, including traders and shop staff. That's intended.
- The chart shows the most searched cards, not the fastest rising: a card that rises from nothing but stays out of the top ten isn't on it. On the year, 365 points a line are denser than the plot is wide; the tooltip and the table still give each day.
- Pushing a card up still takes many visitors (once a day each, ADR 0016). The sign-in guards only who reads the numbers: searches count without an account.
- SQLite's queries hold up the whole server while they run, and anyone signed in can ask for them, so each period's page and tables are worked out at most once in 5 minutes (`STATS_CACHE_MS` in `stats-route.ts`) and are up to that old. On a made-up year, one takes about 0.26 s at 100 searches a day and 1.2 s at 550 (1.3 s and 5.9 s before the queries were rewritten, on every request). If the traffic gets there, keep daily counts or move the queries to a worker.
