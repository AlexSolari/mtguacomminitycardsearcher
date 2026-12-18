# 0021. Each day's top cards in the trend chart

Status: Accepted, 2026-12-18. Amends ADR 0018, decision 3: which cards "Топ-10 карт за днями" draws.

## Context

ADR 0018's chart drew the period's ten most searched cards, a line each per day. The owner wanted each day to have its own top ten instead: a card searched a lot on one day, but not enough over the whole period, never showed, and on a 30-day period the chart said little about any single day.

A day's top ten changes from day to day, so the chart can no longer have just ten lines. We looked at keeping the period's ten lines and listing each day's own top in the tooltip, a table of each day's ranking, and stacked bars per day. The owner chose a line for every card that made at least one day's top ten.

## Decisions

### 1. The cards: every card in some day's top, by searches or by clicks

`StatsStore.trend(days)` counts each card's searches and clicks per Kyiv day, as `daily` does, and for each day takes the top `TREND_CARDS` (10) by searches and the top 10 by clicks. A card with none that day isn't in that day's top. `SearchStats.trend` holds every card in some day's top by either, each with both series and `top`, the measures it made a top by.

The toggle ("Пошуки" / "Переходи") shows the cards whose `top` has its measure (`trendLines`), so clicks have their own daily top rather than the clicks of the most searched cards. Searches made before the period's first Kyiv day no longer count toward any card, since the cards come from the days alone.

### 2. One order, so a tie is cut the same way everywhere

The cards are ordered by searches in the days, then clicks, then name. Each measure's lines are that order sorted by the measure's total (a stable sort), and a day's top is that order sorted by the day's figure. The server picks the tops with this order, and the browser's tooltip (`dayTop`) ranks a day the same way, so both cut a tie at tenth place at the same card, on every load.

### 3. The chart

All lines are grey but the one picked in the legend, as before (ADR 0018). The picked card is kept by name, so it stays picked when the toggle changes the lines if it has a line there; otherwise the most active card is. The legend lists the cards by their total in the period and shows the first 20 (`LEGEND_CARDS`), with "Ще N карт" for the rest; picking a later card with ↑/↓ opens it. The crosshair's tooltip lists that day's top ten, and the picked card after them if it isn't among them. The Excel has a column per line.

## Consequences

- A card popular on one day is on the chart, even if it's quiet the rest of the period.
- The number of lines grows with the period and the traffic: on a year, hundreds of cards, each with 365 searches and 365 clicks in the answer. At today's traffic that's an answer of a few hundred kB to a couple of MB for the year, and many overlapping grey lines; the tooltip, the legend and the Excel still give each figure. If it gets too heavy, send the series sparsely or cap the cards.
- The legend's totals are the days' (Kyiv), not `popular`'s period (the last N × 24 hours), so they can differ slightly from the table's.
