# 0017. Profile photos in the account avatar

Status: Accepted. 2026-12-14.

## Context

The search results and the account pages end their top row with the signed-in user's avatar, which opens the account menu (`AccountButton` in `src/components/layout/account-button.tsx`). Telegram's ID token carries a `picture` claim, a link to the user's profile photo, under the `profile` scope the sign-in already asks for (ADR 0007), so it came with every sign-in and was dropped.

## Decisions

### 1. The photo's link is stored at each sign-in, and shown only to the user themself

`identity` in `src/server/auth/telegram-login.ts` reads `picture` (an https link of at most `MAX_PHOTO_URL` characters, else none), `UserStore.login` stores it in `users.photo_url`, replacing the last one (none clears it), and `/api/auth/me` returns it as `photoUrl`. Nothing else shows it: buyers, moderators and the Telegram messages see names and usernames only. Users made from chat posts (ADR 0015) have none until they sign in.

### 2. The browser loads it from Telegram, without a referrer

The avatar is an `<img>` of Telegram's link with `referrerPolicy='no-referrer'`. Serving it ourselves would add a route, storage and a cache for an image only its owner sees, and Telegram already knows that person. Without the referrer, Telegram doesn't learn which of our pages asked.

### 3. The first letter of the name is the fallback

The docs say nothing about how long a link lives, its size, or a user without a photo, so the avatar shows the first letter of the name when there's no link or the image fails to load (`Avatar`). The next sign-in brings a fresh link.

## Consequences

- The privacy note (`PrivacyNote` in `src/components/account.tsx`) lists the photo's link among what signing in stores; deleting the account deletes it with the user row.
- Showing the photo anywhere else (to buyers, moderators) is a new decision: it's more personal data in front of other people.
- If Telegram's links turn out to expire within a session's life, avatars fall back to the letter until the next sign-in; serving the image ourselves would fix that.
- Never log the link, as with names and usernames: it identifies the user.
