import type { ListRefreshError } from '@/shared/account';

// Card watches: a signed-in user asks to be told, in Telegram, when a card turns up in stock. What the watch routes
// answer, and the limits both sides check. Shared between server and frontend — keep free of server-only imports.

// GET /api/watches lists these; POST /api/watches answers one.
export type Watch = {
    id: number;
    card: string; // the card's name, as Scryfall gives it (the front face of a double-faced card)
    maxPrice: number | null; // UAH: only offers at or under it count; null, any price
    createdAt: number;
    expiresAt: number; // after this the card isn't checked any more; adding it again renews it
    checkedAt: number | null; // its last check, null before the first
    notifiedAt: number | null; // the last message about it
    found: number; // the offers within the price limit its last check found: 0, not in stock
    fromPrice: number | null; // UAH, the cheapest of them; null when none has a price (traders' offers only)
};

// GET /api/watches: the user's watches, newest first, and how many they may have. `bot` is the Telegram bot's
// @username, without the @, which writes to them once they've pressed Start in it; null when notifications are off.
export type MyWatches = { watches: Watch[]; max: number; bot: string | null };

// GET /api/admin/watches?q=…, for moderators: who watches what (a moderator can remove any watch, DELETE
// /api/admin/watches/:id, and ban its owner unless `admin`). `watchers` are the users whose newest watch is newest
// first, at most MAX_SEARCH_RESULTS; with a search, those it finds by @username or name, with all their watches, or
// by a card's name, with just those watches.
export type ModeratedWatcher = {
    id: number;
    username: string;
    displayName: string;
    banned: boolean;
    admin: boolean; // a moderator, who can't be banned
    watches: Watch[];
};
export type ModeratedWatches = {
    watchers: ModeratedWatcher[];
    users: number; // everyone with a watch, search or not
    cards: number; // distinct cards with a live watch of a user who isn't banned: what the checker searches
    capacity: number; // how many distinct cards it can check every CHECK_EVERY_HOURS
};

// POST /api/watches/import {link}: the cards of a list on MTGGoldfish, ManaBox or Moxfield (the sources /lists takes),
// each once and without basic lands, for /watches to offer. Nothing is watched until the user picks.
export type ImportedCards = { title: string | null; cards: string[] };

// Why POST /api/watches/import failed: not a list link, too soon after the last, or the list couldn't be read.
export type WatchImportError = 'invalid-link' | 'too-soon' | ListRefreshError;

// Each import reads a page from the list's source, which the nightly refresh shares, so one user's are spaced.
export const IMPORT_EVERY_MS = 30_000;

// Why POST /api/watches/test (a message to check the bot can reach the user) failed.
export type TestMessageError =
    | 'not-started' // Telegram refused: the user hasn't pressed Start in the bot, or blocked it
    | 'unavailable' // Telegram didn't answer
    | 'notifications-off' // the server has no bot
    | 'too-soon'; // the user sent one less than TEST_MESSAGE_EVERY_MS ago

export const TEST_MESSAGE_EVERY_MS = 30_000;

// The body of POST /api/watches. Adding a card already watched updates its price and renews it.
export type WatchRequest = { card: string; maxPrice?: number | null };

// Why POST /api/watches refused one.
export type WatchError =
    | 'invalid-card' // not a name a card could have
    | 'unknown-card' // Scryfall knows no such card
    | 'lookup-unavailable' // Scryfall couldn't be asked just now (503): the card may exist, try again later
    | 'invalid-price' // not a whole number from 1 to MAX_WATCH_PRICE (or null)
    | 'too-many' // the user has MAX_WATCHES_PER_USER already
    | 'too-soon'; // too many new names in a short time (429, WATCH_BUCKETS)

// Each distinct watched card costs a request or more per shop at every check, so the number is capped.
export const MAX_WATCHES_PER_USER = 30;
// A watch nobody renews stops after this long, so cards nobody waits for any more stop costing requests.
export const WATCH_DAYS = 60;
// How often a watched card is searched again (WatchChecker); /watches says so.
export const CHECK_EVERY_HOURS = 4;
// UAH; anything bigger isn't from our frontend.
export const MAX_WATCH_PRICE = 1_000_000;
