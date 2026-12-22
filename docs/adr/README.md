# Architecture decision records

Why the code is the way it is, where that isn't already in [AGENTS.md](../../AGENTS.md).
AGENTS.md holds the rules every change must follow; these hold the reasoning behind decisions local to one area.
A comment that relies on one ends with `(ADR NNNN)`.

| ADR                                               | Area                                                                                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [0001](0001-scryfall-name-lookups.md)             | Scryfall name lookups: the name cache, bulk lookups, request headers, the index's contents           |
| [0002](0002-batched-shop-apis.md)                 | Batched shop APIs: splitting rejected batches, pairing answers, Mana Vault's window budget           |
| [0003](0003-shop-client-requests.md)              | Shop client requests: request spacing, error details, the client span                                |
| [0004](0004-request-input-limits.md)              | Request input limits: body sizes, searchable names, card caps, API 404s                              |
| [0005](0005-tracing-and-telemetry.md)             | Tracing and telemetry: OpenTelemetry setup, span attributes, Sentry events                           |
| [0006](0006-sqlite-migrations.md)                 | SQLite migrations: newer schemas, table rebuilds, foreign keys, WAL                                  |
| [0007](0007-telegram-sign-in-details.md)          | Telegram sign-in details: algorithms, scope, the user id claim                                       |
| [0008](0008-traders-lists-rules.md)               | Traders' lists rules: bans, ownership, size, rates, parsing, prices, notifications                   |
| [0009](0009-shop-specific-integration-choices.md) | Shop-specific choices: Citadel, Magic Swamp, Nerdik, CartOn's query score                            |
| [0010](0010-how-offers-become-results.md)         | How offers become results: one per offer, grouping, best price, keys                                 |
| [0011](0011-order-planner.md)                     | Order planner: no delivery cost, trying every shop combination, merging lines                        |
| [0012](0012-frontend-state-and-urls.md)           | Frontend state and URLs: query string, `#plan`, filters, sessions, imports, lazy loading             |
| [0013](0013-magic-world-inventory-sync.md)        | Magic World: hourly inventory sync, local search, keeping the last good snapshot                     |
| [0014](0014-card-watches.md)                      | Card watches: one check per card, pace, what's news, Magic World's snapshot, the bot                 |
| [0015](0015-lists-from-chat-posts.md)             | Lists from public Telegram chats: the poster as a user, the bot's feed, expiry, opt-outs             |
| [0016](0016-search-statistics.md)                 | Search statistics: rows without who, once a day per visitor, what counts, a year's data              |
| [0017](0017-profile-photos.md)                    | Profile photos: stored at sign-in, shown only to the user, loaded from Telegram, a letter fallback   |
| [0018](0018-public-statistics.md)                 | Statistics for every signed-in user: /stats, searches opened from it not counted, top cards daily    |
| [0019](0019-mtggoldfish-through-crawlora.md)      | MTGGoldfish lists through Crawlora's hosted API: the exception, the fallback, reading its rows       |
| [0020](0020-offers-from-telegram-channels.md)     | Offers from public Telegram channels: replaced each load, approved per channel, a group of their own |
| [0021](0021-daily-top-cards.md)                   | Each day's top cards in the trend chart: by searches and by clicks, one order for ties, the legend   |
| [0022](0022-chat-feed-push.md)                    | The chats' bot pushes its feed: whole snapshots, stale ones ignored, a wipe guard, a 4 MB body       |
| [0023](0023-offer-order-and-nbu-rate.md)          | The offers' order: shops, players or mixed; the NBU's dollar rate, fetched once a Kyiv day           |
| [0024](0024-chat-lists-no-username.md)            | Chats' posters without a username, reached through their post; lists from private chats              |
| [0025](0025-chat-lists-of-signed-in-posters.md)   | Chat lists from posters who have signed in: added for review, their name kept, their own lists kept  |

## Adding one

Copy the shape of an existing ADR (Status, Context, Decisions, Consequences), take the next number, and add it to the table.
Name files and identifiers, not line numbers. When a decision is reversed, mark the ADR superseded rather than deleting it.
