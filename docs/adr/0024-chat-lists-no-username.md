# 0024. Lists from posters without a username, and from two private chats

Status: Accepted, 2026-12-22. Amends ADR 0015 §2.

## Context

ADR 0015 imported a chat's list only if its poster had a Telegram username, because buyers contact traders there, and only from public chats, because a private chat's post (`t.me/c/…`) opens only for its members. On the bot's data that left out about a third of the sale lists:

- many posters have no username;
- two of the three trade chats the bot follows are private: Black Market MTG trade chat and MW SINGLES.

A buyer can still reach those sellers: through the post the list was found in, which opens the chat at the poster's message. For a private chat, that works only for its members, and the trade chats are where those buyers already are.

The bot (tradeMonitor) now sends those lists: `username` is null for a poster it knows none for, and a post in one of the chats its owner chose has the `t.me/c/<chat id>/<message>` link.

## Decisions

### 1. A chat's poster may have no username

`ChatList.username` is a username or null (`chatListEntry` in `src/server/lists/chat-feed-ingest.ts`). `users.username` is nullable (migration 12, which rebuilds `users`, ADR 0006). A later post without one doesn't erase a username we have (`coalesce` in `ListStore.importFromChat`).

Signing in still requires a username (`no-username` in `auth-route.ts`): a signed-in `User` always has one, and only users made from a chat post may lack it (`SellerRow`, `ReviewedList`, `ListOffer`, `Seller` and the moderators' types are `string | null`).

Where the site would show `@username`, it shows the user's name (`telegramHandle` in `src/shared/account.ts`), and moderators see "без @username" in its place. An offer from such a poster opens their post instead of their profile (`traderOffer` in `trader-list-searcher.ts`), and the order plan keeps each such poster apart by that post rather than merge two people of the same name (`traderMatches` in `src/lib/order-plan.ts`).

### 2. A private chat's post is accepted for lists

`chatListEntry` takes `https://t.me/c/<chat id>/<message>` beside the public form. Which private chats are sent is the bot's choice (its `PRIVATE_CHATS`), not the site's: the site trusts the feed as it does for public chats, and every list is reviewed (ADR 0015 §3).

Channels' offers stay public-only (`channelOf` checks `PUBLIC_POST`): a sale channel is approved by its username (ADR 0020).

## Consequences

- Moderators review lists whose sellers buyers outside those chats can't reach. Whether such a list is worth approving is their call.
- "Показати списки" for a seller without a username searches by their name, which may also find someone of the same name.
- A poster without a username who signs in has to add one first, as before; their imported lists become theirs once they do.
- If the bot adds a private chat, its lists arrive with no change here. Removing one is the bot's change too.
