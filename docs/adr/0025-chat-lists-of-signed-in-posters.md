# 0025. Chat lists from posters who have signed in

Status: Accepted, 2026-12-22. Amends ADR 0015 §3.

## Context

ADR 0015 skipped a chat's list when its poster had signed in, reasoning that a trader with an account adds their own lists on `/lists`. In practice they don't: they keep posting in the trade chats, and their new lists never reached the site. The bot's log showed them found and classed as for sale, while `/admin` had no trace of them, only a `joined` count in the site's log.

## Decisions

### 1. A signed-in poster's new chat list is added for review

`ListStore.importFromChat` treats a poster who has signed in like any other: a list new to the site is added under their account, `pending`, with its post, and counts as `added`, so moderators are told. It still counts toward `MAX_LISTS_PER_USER` (`too-many` past it), and opted-out and banned posters are still skipped. The `joined` outcome is gone.

Their lists were always live (the `LIVE` condition), so the 30 days of ADR 0015 §4 don't apply to them, as for any signed-in owner.

### 2. Their name comes from their sign-in

The import doesn't change the name or username of a user who has signed in: `UserStore.login` sets those from Telegram each time they sign in, and the bot's copy may be older.

### 3. A list the owner added stays theirs

Posting a list in a chat that its owner added on `/lists` counts as `reposted` but leaves it without a post (`posted_at < ?` doesn't match a null `posted_at`), so it stays under "Додані продавцем" and search doesn't treat it as a chat's.

## Consequences

- A trader who signed in sees lists in `/lists` they didn't add there, waiting for review. They can delete them; a deleted list is imported again from its next post, as before for posters who hadn't signed in. Only deleting the account stops imports (`import_optouts`).
- Moderators get these lists in the usual queue, marked as from a chat, without "без входу на сайт".
