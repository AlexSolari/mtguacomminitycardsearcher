import {
    IMPORT_EVERY_MS,
    MAX_WATCH_PRICE,
    MAX_WATCHES_PER_USER,
    TEST_MESSAGE_EVERY_MS,
    WATCH_DAYS,
    type ImportedCards,
    type ModeratedWatcher,
    type ModeratedWatches,
    type MyWatches,
    type TestMessageError,
    type Watch,
    type WatchError,
    type WatchImportError
} from '@/shared/watches';
import { normalize, properName } from '@/shared/matching';
import { MAX_SEARCH_RESULTS } from '@/shared/account';
import type {
    NameResolver,
    ResolvedName
} from '@/server/scryfall/name-resolver';
import { isSearchableName } from '@/server/search/searchable-name';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import type { User } from '@/server/auth/user-store';
import type {
    OwnedWatch,
    StoredWatch,
    WatchStore
} from '@/server/watches/watch-store';
import { CHECK_CAPACITY } from '@/server/watches/watch-checker';
import { userMatcher } from '@/server/auth/user-matcher';
import { parseListLink } from '@/server/lists/list-link';
import {
    ListRefreshFailure,
    type ListReader
} from '@/server/lists/list-reader';
import { logger } from '@/server/observability/logger';
import {
    error,
    noContent,
    noStore,
    rowId,
    searchQuery
} from '@/server/http/json-route';
import { readJson, SMALL_BODY_BYTES } from '@/server/http/read-body';
import {
    RateLimiter,
    tooManyRequests,
    type Bucket
} from '@/server/http/rate-limiter';
import { HttpError } from '@/server/outbound/shop-client';
import type { WatchNotifier } from '@/server/watches/watch-notifier';

// A user's card watches:
//   GET    /api/watches                    → MyWatches
//   POST   /api/watches {card, maxPrice?}  → Watch: added, or updated and renewed | 400/429/503 {error: WatchError}
//   DELETE /api/watches/:id                → 204
//   POST   /api/watches/test               → 204: a message from the bot | 4xx/5xx {error: TestMessageError}
//   POST   /api/watches/import {link}      → ImportedCards: a list's cards, to pick from | 4xx/5xx {error: WatchImportError}
//   GET    /api/admin/watches?q=…          → ModeratedWatches, for moderators
//   DELETE /api/admin/watches/:id          → 204: any user's watch, for moderators (bans are admin-route.ts's)
// Everything needs a session; writes take JSON only (see lists-route.ts).

const WATCH_MS = WATCH_DAYS * 24 * 60 * 60_000;

// New names one user may have looked up over time: those the card index can't place go to Scryfall, whose 2 requests a
// second every search shares. /watches adds a list's cards one request at a time, up to MAX_WATCHES_PER_USER.
export const WATCH_BUCKETS: Bucket[] = [
    { capacity: 60, refillMs: 60_000 },
    { capacity: 300, refillMs: 3_600_000 }
];

// A moderator's search: "@name" or a piece of a username or Telegram name finds a user with all their watches;
// anything else also finds the watches on cards whose name has it.
function watcherMatcher(query: string): (w: OwnedWatch) => boolean {
    const user = userMatcher(query);
    if (query.startsWith('@')) return (w) => user(w.owner);
    const needle = normalize(query);
    return (w) => user(w.owner) || normalize(w.card).includes(needle);
}

// Watches newest first, grouped by owner in the order of their newest.
function byWatcher(
    watches: OwnedWatch[],
    isAdmin: (user: User) => boolean
): ModeratedWatcher[] {
    const watchers = new Map<number, ModeratedWatcher>();
    for (const w of watches) {
        const watcher = watchers.get(w.userId) ?? {
            id: w.userId,
            username: w.owner.username,
            displayName: w.owner.displayName,
            banned: w.owner.banned,
            admin: isAdmin(w.owner),
            watches: []
        };
        watcher.watches.push(myWatch(w));
        watchers.set(w.userId, watcher);
    }
    return [...watchers.values()];
}

// Nobody waits for a basic land to come into stock, and decks are full of them.
const BASICS = new Set([
    'plains',
    'island',
    'swamp',
    'mountain',
    'forest',
    'wastes'
]);
const isBasic = (key: string) => BASICS.has(key.replace(/^snow covered /, '')); // normalize turns the hyphen into a space

// A list's card names, each once (by normalize), in the list's order, basic lands left out.
function listCards(names: string[]): string[] {
    const cards = new Map<string, string>();
    for (const name of names) {
        const key = normalize(name);
        if (!isBasic(key) && !cards.has(key)) cards.set(key, name);
    }
    return [...cards.values()];
}

// Per user, when they last did something limited to one every `ms`: true if they may now (and it's noted). Holds a
// few entries, cleared as they age.
function cooldown(ms: number) {
    const last = new Map<number, number>();
    return (userId: number, at: number) => {
        for (const [id, when] of last) if (at - when >= ms) last.delete(id);
        if (last.has(userId)) return false;
        last.set(userId, at);
        return true;
    };
}

const IMPORT_STATUS: Record<WatchImportError, number> = {
    'invalid-link': 400,
    'too-soon': 429,
    'not-found': 404,
    unreadable: 422,
    'too-large': 422,
    unavailable: 502
};

// A price as sent: whole UAH from 1 to MAX_WATCH_PRICE, or null (or left out) for any price.
function maxPrice(value: unknown): number | null | undefined {
    if (value === null || value === undefined) return null;
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > MAX_WATCH_PRICE
    )
        return undefined;
    return value;
}

// What its last check found is counted against today's price limit: a limit lowered since then leaves dearer offers out
// at once (a raised one shows more only after the next check).
export function myWatch(w: StoredWatch): Watch {
    const within = Object.values(w.stock)
        .flat()
        .filter((p) => w.maxPrice === null || (p !== null && p <= w.maxPrice));
    const prices = within.filter((p) => p !== null);
    return {
        id: w.id,
        card: w.card,
        maxPrice: w.maxPrice,
        createdAt: w.createdAt,
        expiresAt: w.expiresAt,
        checkedAt: w.checkedAt,
        notifiedAt: w.notifiedAt,
        found: within.length,
        fromPrice: prices.length > 0 ? Math.min(...prices) : null
    };
}

export function watchesHandlers(
    watches: WatchStore,
    auth: SessionAuth,
    names: NameResolver,
    // the bot that writes to users; null when notifications are off
    bot: Pick<WatchNotifier, 'botUsername' | 'sendTest'> | null,
    now = () => Date.now(),
    // reads lists to import; the traders' lists' reader, so each source's rate limit is shared
    reader: Pick<ListReader, 'read'> | null = null,
    rate = new RateLimiter(WATCH_BUCKETS, now)
) {
    const signedIn = sessionGuard(auth);
    const mayTest = cooldown(TEST_MESSAGE_EVERY_MS);
    const mayImport = cooldown(IMPORT_EVERY_MS);
    const importError = (reason: WatchImportError) =>
        error(reason, IMPORT_STATUS[reason]);
    return {
        mine: signedIn(async (user) => {
            const body: MyWatches = {
                watches: watches.ofUser(user.id).map(myWatch),
                max: MAX_WATCHES_PER_USER,
                bot: bot && (await bot.botUsername())
            };
            return Response.json(body, { headers: noStore });
        }),

        // The card is looked up as a search would, and stored by Scryfall's name, so every user watching it shares
        // one check, and the checker never asks Scryfall again.
        save: signedIn(async (user, req) => {
            const body = await readJson(req, SMALL_BODY_BYTES);
            const typed =
                typeof body?.card === 'string' ? body.card.trim() : '';
            if (!isSearchableName(typed))
                return error('invalid-card' satisfies WatchError, 400);
            const price = maxPrice(body?.maxPrice);
            if (price === undefined)
                return error('invalid-price' satisfies WatchError, 400);
            const mine = watches.ofUser(user.id);
            // a card already watched, as /watches sends it to change its price, is known: Scryfall isn't asked again
            const known = mine.find((w) => w.nameKey === normalize(typed));
            if (!known) {
                // before the lookup, so a full list costs none; a watched card typed another way is refused too
                if (mine.length >= MAX_WATCHES_PER_USER)
                    return error('too-many' satisfies WatchError, 400);
                const taken = rate.take(String(user.id));
                if (!taken.ok)
                    return tooManyRequests(taken.retryAfterMs, {
                        error: 'too-soon' satisfies WatchError
                    });
            }
            const placed: ResolvedName = known
                ? {
                      name: known.card,
                      fullName: known.fullName,
                      foundBy: 'scryfall'
                  }
                : await names.resolve(typed, req.signal);
            if (placed.unavailable)
                return error('lookup-unavailable' satisfies WatchError, 503);
            // a name nothing could place would be checked forever for a card that doesn't exist
            if (!placed.foundBy)
                return error('unknown-card' satisfies WatchError, 400);
            const { fullName } = placed;
            const name = properName(placed.name, fullName);
            const nameKey = normalize(name);
            const existing = mine.some((w) => w.nameKey === nameKey);
            // counted again: another request may have added one during the lookup
            if (!existing && watches.count(user.id) >= MAX_WATCHES_PER_USER)
                return error('too-many' satisfies WatchError, 400);
            const at = now();
            const watch = watches.save(
                user.id,
                { name, nameKey, fullName, maxPrice: price },
                at,
                at + WATCH_MS
            );
            logger.info(existing ? 'watch renewed' : 'watch added', {
                user: user.id,
                watch: watch.id,
                card: name
            });
            return Response.json(myWatch(watch), {
                status: existing ? 200 : 201
            });
        }),

        remove: signedIn((user, _req, id: string) => {
            const watchId = rowId(id);
            if (!watchId || !watches.remove(watchId, user.id))
                return error('Not found', 404);
            logger.info('watch deleted', { user: user.id, watch: watchId });
            return noContent();
        }),

        // Reads the list now, through its source's client, and answers its cards; adding them is the client's, card by
        // card, so each is checked as any other.
        importList: signedIn(async (user, req) => {
            const body = await readJson(req, SMALL_BODY_BYTES);
            const link =
                typeof body?.link === 'string'
                    ? parseListLink(body.link.trim())
                    : null;
            if (!link || !reader) return importError('invalid-link');
            if (!mayImport(user.id, now())) return importError('too-soon');
            try {
                const list = await reader.read(link, req.signal, {
                    forImport: true
                });
                const answer: ImportedCards = {
                    title: list.title ?? null,
                    cards: listCards(list.cards.map((c) => c.name))
                };
                logger.info('watch list imported', {
                    user: user.id,
                    source: link.source,
                    cards: answer.cards.length
                });
                return Response.json(answer);
            } catch (err) {
                const reason =
                    err instanceof ListRefreshFailure
                        ? err.reason
                        : 'unavailable';
                logger.info('watch list import failed', {
                    user: user.id,
                    source: link.source,
                    reason
                });
                return importError(reason);
            }
        }),

        everyone: signedIn((_user, req) => {
            const query = searchQuery(req);
            const all = watches.everyone();
            const body: ModeratedWatches = {
                watchers: byWatcher(
                    query ? all.filter(watcherMatcher(query)) : all,
                    auth.isAdmin
                ).slice(0, MAX_SEARCH_RESULTS),
                users: new Set(all.map((w) => w.userId)).size,
                cards: watches.watched(now()).length,
                capacity: CHECK_CAPACITY
            };
            return Response.json(body, { headers: noStore });
        }, true),

        removeAny: signedIn((user, _req, id: string) => {
            const watchId = rowId(id);
            const owner = watchId ? watches.removeAny(watchId) : null;
            if (owner === null) return error('Not found', 404);
            logger.info('watch deleted by moderator', {
                user: owner,
                watch: watchId,
                moderator: user.id
            });
            return noContent();
        }, true),

        // The bot can write only to someone who has pressed Start in it, and nothing tells us they have: this
        // message is how the user (and the page) finds out.
        test: signedIn(async (user) => {
            if (!bot)
                return error(
                    'notifications-off' satisfies TestMessageError,
                    503
                );
            if (!mayTest(user.id, now()))
                return error('too-soon' satisfies TestMessageError, 429);
            try {
                await bot.sendTest(user.telegramId);
            } catch (err) {
                // 403: not started, or blocked; 400: Telegram has no chat with them yet
                const refused =
                    err instanceof HttpError &&
                    (err.status === 403 || err.status === 400);
                logger.info('test message failed', {
                    user: user.id,
                    status: err instanceof HttpError ? err.status : undefined
                });
                return refused
                    ? error('not-started' satisfies TestMessageError, 409)
                    : error('unavailable' satisfies TestMessageError, 502);
            }
            logger.info('test message sent', { user: user.id });
            return noContent();
        })
    };
}
