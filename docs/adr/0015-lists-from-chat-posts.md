# 0015. Traders' lists found in public Telegram chats

Status: Accepted, 2026-12-13.

## Context

Ukrainian traders post their MTGGoldfish, ManaBox and Moxfield sale lists in Telegram trade chats far more often than they add them on `/lists`. A separate bot records those chats' messages and the list links in them. In two weeks it found 59 lists from 17 posters. Most of them never reach search.

Until now a list reached search only with its owner's consent: they signed in, submitted it, and a moderator approved it. Importing lists from chats changes that, so this decision limits what's imported and gives posters a way to take over their lists or have them removed. The chat's admins are told before the first import.

## Decisions

### 1. The poster becomes a user, made from their Telegram id

An imported list belongs to a real `users` row, built from the post's sender: their Telegram id, username and name. Its `joined_at` is null until they first sign in. Telegram user ids are the same for bots and for sign-in (the ID token's `id` claim, ADR 0007), so `UserStore.login` finds that row. Signing in sets `joined_at`, and the lists are theirs with no separate claim step.

Lists without an owner (a nullable `lists.user_id`) were the alternative. Every query that joins `users` would have needed a case for them: search, the refresh schedule, moderation, bans and the contact link. They would also have hit the one-owner rule (ADR 0008 §2): a list imported first would block its owner from adding it. With a user row, nothing in that path changes.

Where: migration 5 in `src/server/db/database.ts`, `UserStore.login` in `src/server/auth/user-store.ts`.

### 2. Only sale lists from public chats, by posters with a username, in their own posts

The bot's feed keeps:

- lists the bot classed as for sale, in a post the bot also classed as a sale post;
- lists posted in a chat with a public username, whose posts open for everyone. Links into private chats (`t.me/c/…`) open only for their members;
- lists whose poster has a username, because buyers contact the trader there;
- lists in a post the poster wrote, not a forward, whose sender may not own the list;
- lists the source doesn't report as gone.

_Amended 2026-12-21: the bot no longer fetches the lists, so it neither drops lists their source reports as gone nor classes a list by its own title ("Wish List", "Trade"). It classes them by the post's wording alone. MTGGoldfish's Cloudflare challenge (ADR 0019) had already stopped it reading those lists, and the site reads every list anyway. Moderators' review (§3) is now what catches a list that's gone or whose title says it isn't for sale, and the site's refresh marks a list that's gone after approval as `not-found`._

_Amended 2026-12-22 by ADR 0024: posters without a username are imported too, and so are lists from the private chats the bot's owner chose._

The server checks again what it can: the post link's shape (`PUBLIC_POST`), the username and the list link (`chatListEntry` in `src/server/lists/chat-feed-ingest.ts`).

Only those fields leave the bot's database. The message text, other senders and the raw Telegram objects stay with the bot.

### 3. The site loads the bot's feed hourly, and every list is reviewed

_Superseded in how the feed arrives: the bot pushes it since ADR 0022. The rest of this section (imports only add, skipped posters, review) still holds, with "a load" read as "a snapshot"._

The bot doesn't write to the site: it publishes the lists as a JSON feed (`CHAT_LISTS_URL`, behind `X-API-Key` = `CHATLISTS_API_KEY`), and `ChatListLoader` reads it at start and then hourly (in-process `Bun.cron`), one small request. Without the key the import is off.

chz.name goes offline in power outages while the bot keeps recording posts, so a failed load is a warning and the next good load catches up. Imports only add, so an outage, or an empty feed, takes nothing out of search. After `FAILURES_TO_ALERT` (6) failed loads in a row the outage is logged as an error once, which reaches Sentry, and the next good load logs that the feed is back. A refused key (the feed answers 404) is an error every time. Each new list joins the normal review queue with its post link, so a person checks it really is that poster's sale list. A list posted again only moves its post on (`reposted`). Posters who have signed in, opted out or been banned are skipped. So are lists someone else has, and lists past `MAX_LISTS_PER_USER`. A poster who has signed in adds their own lists. _Amended 2026-12-22 by ADR 0025: posters who have signed in are no longer skipped; their new lists are added for review._ When a load adds lists, moderators get one Telegram message with the count (`AdminNotifier.chatListsAdded`).

A moderator uploading an exported file was the first version. It needed someone to run the export and remember to upload, so lists reached review days late, when the 30 days below had partly run out.

Where: `ChatFeedIngest` in `src/server/lists/chat-feed-ingest.ts` (`ChatListLoader` until ADR 0022), `ListStore.importFromChat`.

### 4. A list from a chat shows for 30 days after its latest post, until its poster signs in

The poster didn't choose to list here and can't update or remove the list on the site, so it counts as current only while they keep posting it. After `CHAT_LIST_DAYS` without a new post, the list leaves search and the refresh schedule: the `LIVE` condition in `offers`, `due`, `dueList` and `refreshNow`. Signing in lifts the limit. A new list whose post is already that old isn't added for review (`expired`), since approving it would do nothing; `/admin` marks the ones that have expired since. An approved list posted again after it expired is read at once, whatever the hour, as its cards are from before. Until then, search marks the offer "з чату" with a link to the post (`Seller.fromChat`).

### 5. Removal: by a moderator on request, or by the poster, and remembered

A moderator can delete a user who hasn't signed in (`DELETE /api/admin/users/:id`), with their lists. A poster who signs in can delete lists or their whole account. Every account deletion records the Telegram id in `import_optouts`, which later imports skip.

## Consequences

- Moderators' "Користувачі" tab lists users who never signed in, after those who have, marked "з чату, без входу на сайт". Their `lastLoginAt` is the import's time, so the tab shows when they were added instead.
- An opted-out person who later signs in is an ordinary user. The opt-out only stops imports.
- Card watches see imported offers like any trader's, so watchers may be messaged about them.
- Imported Moxfield lists are read through the temporary Postman User-Agent exception (AGENTS.md, Scraping etiquette).
- If the bot starts covering private chats, they stay out of imports unless decision 2 is revisited. _It was, for two of them: ADR 0024._
