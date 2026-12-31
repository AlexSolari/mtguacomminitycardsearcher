# 0025. Chat lists from posters who have signed in

Status: Accepted, 2026-12-22. Amends ADR 0015 §3. Decision 4 added 2026-12-31.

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

### 4. A deleted list stays deleted until it's posted again

The bot sends every post it knows with each snapshot, so a list deleted on `/lists` came back from the same old post with the next one, and moderators were told of it again. `ListStore.remove` now records the deletion in `deleted_lists` (migration 13), and `importFromChat` skips the list as `deleted` unless its post is newer than that. Posting a list again after deleting it is taken as wanting it back.

The record is the user's, so someone else's post of the same list is still imported, and it goes with their account. Adding the list by hand doesn't clear it: the record matters only while the list doesn't exist, and deleting the list again renews it.

## Consequences

- A trader who signed in sees lists in `/lists` they didn't add there, waiting for review. They can delete them; a deleted list is imported again only from a later post (§4). Only deleting the account stops imports (`import_optouts`).
- Moderators get these lists in the usual queue, marked as from a chat, without "без входу на сайт".
