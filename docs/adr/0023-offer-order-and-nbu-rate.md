# 0023. The offers' order, and the NBU's rate for the mixed one

Status: Accepted, 2026-12-21.

## Context

A card's players' and channels' offers had one place: their own section, "Гравці та канали", after the shops' exact matches and auctions. Some users would rather buy from players and wanted them first; others wanted every offer in one list by price, to see where a player's card stands against the shops'.

One list by price needs a price in UAH for every offer. Shops have one, and channel posts state one (`askingUah`). A player's offer has TCGplayer's USD price, in UAH only when the player set an exchange rate (`usdRate`, ADR 0008); most don't.

## Decisions

### 1. Three orders, one switch

"Порядок" next to the filters: "Магазини першими" (the default, as before), "Гравці першими" (the sellers' section first, then the shops' exact matches under a "Магазини" divider, then auctions) and "Разом". Only the offers' order changes: best price, the totals, the order plan and the summary stay the shops' alone, as AGENTS.md's price rules say. The choice is remembered per browser (`searcher:order`), like the view and the filters. The switch shows only when the results have sellers' offers; without any, the order is the shops'.

### 2. "Разом": exact matches and sellers' offers in one list

`mixedOffers` sorts the shops' exact matches, players' and channels' offers together by `offerUah`: the shop's price, the post's asking price, or the player's USD price at their own rate, else at the NBU's. Offers without one go last; a tie puts the shop first. Auctions, other matches and Art Series keep their sections. The best-price badge stays on the cheapest shop offer even when a player's guide price sorts above it.

A line above the list (option D of the mockups the owner chose from) names the rate and its date and says that sellers' prices are a guide. While the NBU's rate is unknown it says so, and players without a rate of their own show in dollars, at the end.

### 3. The NBU's official rate, fetched once a Kyiv day

The rate is the National Bank of Ukraine's official one, from its open data API (`bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&date=YYYYMMDD&json`): public, with no key, and the reference most Ukrainians know. It's asked for the Kyiv day's date: without one, it answers the latest rate set, which after the NBU's afternoon announcement is already the next day's. `NbuRate` (`src/server/nbu/`) asks through a `ShopClient` of its own, keeps the answer until midnight in Kyiv (the rate is set per day), and shares one request between concurrent callers. A failed request keeps the last rate, with its own date, and the next try waits 10 minutes (`RETRY_MS`), so a down API isn't asked on every page load. An answer without a dollar row, or a rate outside `MIN_USD_RATE`…`MAX_USD_RATE`, counts as a failure.

The browser gets it from `GET /api/usd-rate` (`NbuUsdRate`, cacheable for an hour; a 503 while no rate is known), once per page load and only when the mixed order is chosen, rather than in every search's stream: it's one figure for the whole page.

## Consequences

- A player's offer converted at the NBU's rate can sort above a shop's real price while the player asks more; the note and the "TCGplayer $…" line under the price say it's a guide.
- At most one NBU request a day when it works, and at most six an hour when it doesn't.
- A restart forgets the rate, and the first mixed-order page asks again.
