# 0014. Card watches: telling users in Telegram when a card turns up

Status: Accepted, 2026-12-03. Decisions 1, 3, 4 and 8 amended 2026-12-31.

## Context

Users asked for a way to hear when a card they can't find comes into stock, rather than searching again every day; one suggested someone build a site that polls ours. Polling from outside would multiply searches we can't merge or pace, and every one of them reaches the shops. Built in, a card watched by many users is searched once, at a pace we choose.

The pieces were mostly there: Telegram sign-in (ADR 0007), a bot that already writes to moderators (ADR 0008), the search pipeline with its per-shop clients and result cache, in-process `Bun.cron`, and SQLite.

## Decisions

### 1. A watch is a card by Scryfall's name, one check for all its watchers

`POST /api/watches` resolves the typed name the way a search does (the local index, then Scryfall) and stores Scryfall's name (`properName`, so "!!!sol ring???" is stored as "Sol Ring"), its full name, and `normalize(name)` as `name_key`. Watches saved as typed, before that, are corrected when the server starts (`WatchStore.correctNames`). Every user's watch on a card shares one search, and the checker never asks Scryfall again. A name nothing could place is refused (`unknown-card`): it would be searched for ever for a card that doesn't exist. When the index can't place it and Scryfall can't be asked (paused after a 429, down, failing), it's a 503 `lookup-unavailable` instead, since the card may well exist (one newer than `card-names.json`); a card the user already watches is updated from its stored names, without asking either.

One user may have 60 new names looked up a minute and 300 an hour (`WATCH_BUCKETS`), then gets a 429 `too-soon`: names the index can't place share Scryfall's 2 requests a second with every search. A user with `MAX_WATCHES_PER_USER` watches is refused before the lookup, so a watched card typed another way (in Ukrainian, say) is refused then too.

### 2. Pace: every 4 hours, 20 cards per 10-minute run

`WatchChecker` wakes every 10 minutes (`RUN_CRON`) and searches at most `CARDS_PER_RUN` (20) cards not checked for `CHECK_EVERY_HOURS` (4). That's at most 2,880 searches a day, enough for 480 distinct cards every 4 hours; past that, checks come less often, never faster.

The scraped shops see one of a run's cards at a time (`SCRAPED_AT_ONCE`), less than one person searching. The batched APIs get the whole run, which goes out in a request or two. Searches go through `CardSearchService`, so a card someone searched in the last 30 minutes comes from the cache.

A user may watch `MAX_WATCHES_PER_USER` (30) cards. A watch runs `WATCH_DAYS` (60) days from when it was added or renewed, so cards nobody waits for any more stop costing requests; an expired one stays on the page for 30 days (`KEEP_EXPIRED_MS`) to be renewed, then is deleted.

"Right away" isn't on offer: we'd have to search the shops far more often. The page says how often cards are checked.

### 3. What's news

An offer counts when it's the card itself (`isExactMatch`), at a fixed price: no auctions, no Art Series, and at or under the watch's price limit if it has one. Traders' offers have no UAH price, so they count only for a watch without a limit.

Each watch keeps the offers its owner has been told of (`seen`), by key (`offerKey`: shop, link, list, name, finish, condition, language; not the price). An offer the last check no longer found is dropped from it. Only offers whose key is missing from it are announced, so a shop changing a price isn't news, and an offer that sold out and came back is. A shop that failed during a check says nothing about its offers, so its keys are kept, and its offers aren't announced again when it recovers. The same goes for the offers missing from a partial answer (`SearchResult.partial`: a follow-up request failed), while those it does have are compared as usual.

### 4. One message per user per pass, retried if it doesn't arrive

A pass gathers each user's new offers into one Telegram message (`foundMessage`: up to 5 offers per card, the cheapest first and players' after the shops', the rest counted, and a button to the search). If Telegram refuses it, the watches keep their old `seen`, and the next check tries again; what's in stock (§8) is recorded all the same. Between 23:00 and 08:00 Kyiv time the message arrives silently (`isQuietHour`), rather than waiting for the morning.

A message is cut at `MAX_MESSAGE_LENGTH` (3500): Telegram refuses one over 4096 characters, and a refused message is tried again at every check, so it would never arrive. The cards that fit are listed and the rest counted ("і ще 3 карти"); the button searches them all. The length is counted on the HTML, longer than the text Telegram counts, with room for the count and, in dev, the link in the text.
Where: `foundMessage` in `src/server/watches/watch-notifier.ts`.

### 5. Magic World's snapshot is checked whole, for free

Magic World's stock is in memory (ADR 0013). `MwsinglesInventory.onUpdate` calls `WatchChecker.checkShop` after each new snapshot, which compares Magic World's offers for every watched card. It updates only that shop's keys in `seen` and doesn't count as the watch's check (`checkedAt`). So Magic World alerts come about hourly at no cost. Both kinds of pass run one after another on one queue, so they never write the same watch from different searches.

### 6. The bot, and knowing it can write

The messages come from the sign-in bot (`TELEGRAM_BOT_TOKEN`); without a token, watches are stored but the checker doesn't run, and `/watches` says notifications are off. A bot can't write to someone who hasn't pressed Start, and nothing tells us they have. Rather than record a flag from failed sends, `/watches` links to the bot (its username from `getMe`, asked once) and offers a test message (`POST /api/watches/test`, once per 30 s per user): if it arrives, alerts will too. Once a test has arrived or the bot has written about a card, the page shrinks this to a line.

### 8. The page says what's in stock now

Each watch also keeps what its last check found (`stock`: the price of every offer, by key), so `/watches` shows for each card how many offers there are and the cheapest (`found`, `fromPrice`), with no search of its own. They're counted against the watch's current limit, so lowering it takes effect at once; raising it shows more only after the next check.

`seen` served both purposes at first. When Telegram refused a message it kept its old value, so someone who hadn't pressed Start in the bot saw "not in stock" for a card that was, and they rely on the page most. It also held one price per key, though offers can share a key (Mana Vault's rows name no seller), so the page counted them as one and showed the last one's price.

### 7. Buyers use the traders' accounts

Watching needs the same Telegram sign-in as `/lists`, so one account serves both. Sign-in takes `?next=` and returns there (`returnPage`), but only to `/lists` or `/watches`, so a link to our sign-in can't send anyone to another site. Moderators' "Користувачі" tab (once "Продавці", which left buyers out) lists every user, a badge counting the cards each watches, so one search finds anyone to ban, buyer or trader. Their watches are on a "Стеження" tab of their own, where a moderator can remove a watch or ban its owner (a banned user's watches aren't checked), with how many distinct cards are watched against the 480 the checker can search every 4 hours (`CHECK_CAPACITY`): the number to watch before the pace needs revisiting. Deleting the account deletes the watches with it.

### 9. Importing a list to watch

A user can paste a link to a list on the sites traders' lists come from (MTGGoldfish, ManaBox, Moxfield). `POST /api/watches/import` reads it at once through the same `ListReader`, so the import shares each source's client, rate limit and circuit breaker with the nightly refresh, and answers the list's cards, each once and without basic lands. Nothing is watched until the user picks; the cards are then added one by one like any other, within `MAX_WATCHES_PER_USER`. A deck has a hundred cards and room is 30, so when they don't all fit none are ticked, and the page has a filter. One import per user every 30 s (`IMPORT_EVERY_MS`) keeps one person from filling a source's queue.

## Consequences

- The shops get a steady trickle of extra searches, bounded by the pace above whatever the number of users.
- Alerts are hours late for most shops, about an hour for Magic World.
- Telegram ids are only in the database and the bot's requests; logs name the `user`.
- Still one instance only: the checker's queue and pace are in process memory.
