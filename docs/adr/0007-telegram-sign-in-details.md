# 0007. Telegram sign-in details

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

Traders sign in with Telegram's OpenID Connect, code flow with PKCE, done by the server; the ID token is verified against Telegram's JWKS, and accounts without a username are turned away (AGENTS.md, Traders' lists). This record covers details of the token and the request that AGENTS.md doesn't.

## Decisions

### 1. Only RS256 and ES256 ID tokens are accepted

Telegram signs with RS256 by default, and a bot can be set to other algorithms in @BotFather. The verifier uses WebCrypto, and supports the two that WebCrypto verifies: RS256 and ES256. EdDSA and ES256K are left out; a bot set to either fails every sign-in with `unsupported algorithm`. Where: `src/server/auth/id-token.ts` (`ALGORITHMS`).

### 2. Only the `openid profile` scope is asked for

The profile gives the name and username shown to buyers, which is all the app needs. Where: `src/server/auth/telegram-login.ts` (`authorizeUrl`).

### 3. The Telegram user id is the `id` claim, not `sub`

Telegram's `sub` is another identifier. The user id is the `id` claim, which comes as a number or a string of digits; anything else fails sign-in, with an error naming the claims present (never their values). Where: `src/server/auth/telegram-login.ts` (`identity`).

## Consequences

- If a bot's signing algorithm is changed in @BotFather, check it's RS256 or ES256 first, or add it to `ALGORITHMS` with its WebCrypto parameters.
- `users.telegram_id` and `ADMIN_TELEGRAM_IDS` hold the `id` claim's value; switching to `sub` would orphan every account and moderator.
- Asking for more scopes means storing or showing more personal data; keep it to what buyers need to contact a trader.
