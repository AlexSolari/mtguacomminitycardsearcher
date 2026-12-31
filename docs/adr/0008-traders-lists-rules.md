# 0008. Traders' lists rules

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

Traders sign in with Telegram, submit MTGGoldfish, ManaBox or Moxfield lists, and moderators approve them; approved lists' cards show in search under "Гравці". AGENTS.md ([Traders' lists](../../AGENTS.md#traders-lists)) covers sign-in, storage, the night refresh schedule, retries, pricing from Scryfall and the moderators' notifications in general. This record keeps the smaller rules behind them.

The forces: lists are read from sites we don't control, whose formats drift; pricing shares Scryfall's 2-requests-a-second limit with live searches; Telegram limits what a bot may send; and moderators are configured outside the database.

## Decisions

### 1. Moderators can't be banned

The ban endpoint refuses a target who is a moderator (400, "Moderators cannot be banned"), so a moderator can't lock themselves or another moderator out. Moderators come from `ADMIN_TELEGRAM_IDS`, not from the database, so removing one is a configuration change, not a ban. Where: `src/server/lists/admin-route.ts` (the ban handler, via `auth.isAdmin`).

### 2. One list, one owner

A list (its source and ref) can be submitted once, by anyone. A second submission of the same list is skipped, with the reason `mine` for its owner and `taken` for another trader, so a list's cards show under one trader only. Where: `ListStore.submit` in `src/server/lists/list-store.ts` (`ON CONFLICT (source, ref) DO NOTHING`, returning `null`), and the submit route in `src/server/lists/lists-route.ts`.

### 3. A list may have at most 2000 rows

A trader's whole collection can run to thousands of rows. Each 75 rows without a price cost one Scryfall `/cards/collection` request (`MAX_COLLECTION`, Scryfall's maximum), on the client live name lookups share. Past the cap the refresh fails as `too-large` and the owner is asked to split the list. Where: `MAX_LIST_ROWS` in `src/server/lists/list-reader.ts`.

### 4. Exchange rates are bounded to 1–1000 UAH per USD

A trader's rate is stored to the kopiyka, or `null` for none. The bounds are deliberately wide: the hryvnia has been between 8 and 45 to the dollar since 2014, so they only catch gross typos such as an extra digit (4300). Where: `MIN_USD_RATE` and `MAX_USD_RATE` in `src/shared/account.ts`, checked by `usdRate()` in `src/server/lists/lists-route.ts` and, before sending, by `parseRate()` in `src/lib/usd-rate.ts`.

### 5. A malformed row is skipped, not the whole list

The ManaBox and Moxfield parsers turn each row into a card or nothing (`toCard`), and drop the rows that fail; MTGGoldfish's parser skips lines that don't match its line format. One odd row in a list from a site we don't control shouldn't hide the rest. A page without the list at all (a redesign) is still `null`, a failed refresh. Where: `parseManabox` in `src/server/lists/parsers/manabox.ts`, `parseMoxfield` in `src/server/lists/parsers/moxfield.ts`, `parseMtggoldfish` in `src/server/lists/parsers/mtggoldfish.ts`. Issue #18 tracks verifying the etched finish names those parsers expect.

### 6. List card names take Scryfall's spelling only on an exact match

When the card index knows a row's card under exactly that name or one of its faces, the row takes Scryfall's full name ("bonecrusher giant" → "Bonecrusher Giant // Stomp"), which is what `ListStore.offers` matches searches against. The index's looser matches (typos, word pieces) are left out: a list names its cards in full, so a loose match is more likely a card newer than the index than a typo. Anything else keeps the list's own name. Where: `ListRefresher.cardName` in `src/server/lists/list-refresher.ts`.

### 7. A row Scryfall doesn't have is cached too

A price lookup Scryfall can't answer is cached as `NOT_FOUND` (no prices, no image) for the same day as a found price, so it isn't asked again on every refresh. Where: `NOT_FOUND` in `src/server/lists/list-prices.ts`, `PriceCache` in `src/server/lists/price-cache.ts`.

### 8. A known refresh failure is a warning, anything else an error

A `ListRefreshFailure` (the list is gone or private, unreadable, too large, or the source or Scryfall didn't answer) is the source's doing, logged with `logger.warn`. Any other exception is a bug in our code: it's stored as `unavailable` for the owner and logged with `logger.error`, which also reports to Sentry. Where: `ListRefresher` in `src/server/lists/list-refresher.ts` (the refresh's `catch`).

### 9. Moderators' notifications stay inside Telegram's limits

- A message links at most 20 lists (`MAX_ROWS`) and counts the rest: Telegram's limit is 4096 characters, about 40 rows.
- After a message about a trader's lists, the next about theirs waits 10 minutes (`COOLDOWN_MS`): lists they submit meanwhile are held, and go in one message when it ends. Someone adding lists one at a time, or a script adding and deleting them in a loop, sends each moderator a message per window rather than one per submission, and no list goes unannounced. What's held is capped at `MAX_ROWS` lists, the rest counted, so a loop can't grow it.
- The bot's `ShopClient` spaces messages 100 ms apart: Telegram allows a bot about 30 messages a second, and a message per moderator needs far fewer.
- Telegram rejects an inline button that links to localhost, so the "Відкрити модерацію" button is sent only when the admin URL is `https://`; otherwise (in dev) the link goes in the text.

Where: `src/server/lists/admin-notifier.ts` (`MAX_ROWS`, `COOLDOWN_MS`), `src/server/telegram/telegram-bot.ts` (`TelegramBot`'s client and `sendMessage`).

### 10. MTGGoldfish lines: unknown finish markers and Goldfish ids are tolerated

- The finish marker is any one to three upper-case letters in parentheses, so a marker we don't know yet doesn't end up in the card's name. Only the known ones (`F` foil, `FE` etched) set the finish; the rest read as nonfoil. No card name ends that way: "B.F.M. (Big Furry Monster)" doesn't match.
- For some printings it hasn't named, MTGGoldfish puts its own id (a UUID) where the treatment's name goes (seen on 2026 Special Guests). It names nothing we can use, so it's dropped and the row is priced as the set's printing.

Where: `LINE`, `FINISHES` and `GOLDFISH_ID` in `src/server/lists/parsers/mtggoldfish.ts`.

## Consequences

- Removing a moderator means editing `ADMIN_TELEGRAM_IDS` and restarting; there's no in-app way to demote or ban one.
- A trader can't submit a list someone else submitted first; it's skipped as `taken`.
- Raising `MAX_LIST_ROWS` raises the Scryfall requests a refresh may cost on the client live searches use; check `PAUSE_MS` in `list-prices.ts` still leaves room for them.
- A rate between 1 and 8 or above 45 is accepted though implausible (4.3 for 43 passes); the bounds only stop absurd values.
- Lenient parsing hides partial breakage: a format change that breaks some rows shows up as missing cards, not as a failed refresh. Watch for lists that shrink after a source changes.
- Cards newer than the card index keep the list's spelling until the index is refreshed, and a not-found row stays unpriced for a day even if Scryfall adds it meanwhile.
- A new kind of `ListRefreshFailure` must only be thrown for the source's faults, or real bugs stop reaching Sentry.
- If MTGGoldfish adds a finish marker, add it to `FINISHES`; until then such rows read as nonfoil.
