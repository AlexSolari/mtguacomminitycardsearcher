import type { Database } from 'bun:sqlite';
import { properName } from '@/shared/matching';
import type { Watch } from '@/shared/watches';
import type { User } from '@/server/auth/user-store';

// The offers a watch's owner has been told of, so each is announced once: each one's key (WatchChecker's offerKey) and
// its UAH price, null for traders' offers.
export type Seen = Record<string, number | null>;

// The offers a watch's last check found, within its price limit, whether or not its owner could be told: the prices
// under each key, since offers may differ in nothing else (two sellers' copies).
export type Stock = Record<string, (number | null)[]>;

// A watch with what the checker needs: whose it is, the offers already announced and those in stock.
export type StoredWatch = Omit<Watch, 'found' | 'fromPrice'> & {
    userId: number;
    nameKey: string;
    fullName: string;
    seen: Seen;
    stock: Stock;
};

// A watch with its owner, as moderators see it.
export type OwnedWatch = StoredWatch & { owner: User };

// A card at least one user watches, as the checker searches it.
export type WatchedCard = { nameKey: string; name: string; fullName: string };

export type NewWatch = {
    name: string;
    nameKey: string;
    fullName: string;
    maxPrice: number | null;
};

type WatchRow = Omit<StoredWatch, 'seen' | 'stock'> & {
    seen: string;
    stock: string;
};

const WATCH_COLUMNS = `
    watches.id, watches.user_id AS userId, watches.name AS card, watches.name_key AS nameKey,
    watches.full_name AS fullName, watches.max_price AS maxPrice, watches.created_at AS createdAt,
    watches.expires_at AS expiresAt, watches.checked_at AS checkedAt, watches.notified_at AS notifiedAt,
    watches.seen, watches.stock`;

const toWatch = (row: WatchRow): StoredWatch => ({
    ...row,
    seen: JSON.parse(row.seen),
    stock: JSON.parse(row.stock)
});

// Users' card watches. Banned users' watches stay but aren't checked; deleting a user deletes theirs.
export class WatchStore {
    constructor(private readonly db: Database) {}

    // Newest first, expired ones included: the user sees they've stopped and can renew them.
    ofUser(userId: number): StoredWatch[] {
        return this.db
            .query<WatchRow, [number]>(
                `SELECT ${WATCH_COLUMNS} FROM watches WHERE user_id = ?
                 ORDER BY created_at DESC, id DESC`
            )
            .all(userId)
            .map(toWatch);
    }

    // Any user's watch, for a moderator: its owner's id, or null when there's no such watch.
    removeAny(id: number): number | null {
        return (
            this.db
                .query<{ userId: number }, [number]>(
                    'DELETE FROM watches WHERE id = ? RETURNING user_id AS userId'
                )
                .get(id)?.userId ?? null
        );
    }

    // Every user's watches, expired ones and banned users' included, newest first.
    everyone(): OwnedWatch[] {
        return this.db
            .query<
                WatchRow & {
                    telegramId: number;
                    username: string;
                    displayName: string;
                    photoUrl: string | null;
                    userCreatedAt: number;
                    lastLoginAt: number;
                    joinedAt: number | null;
                    banned: number;
                },
                []
            >(
                `SELECT ${WATCH_COLUMNS}, users.telegram_id AS telegramId, users.username,
                        users.display_name AS displayName, users.photo_url AS photoUrl, users.created_at AS userCreatedAt,
                        users.last_login_at AS lastLoginAt, users.joined_at AS joinedAt, users.banned
                 FROM watches JOIN users ON users.id = watches.user_id
                 ORDER BY watches.created_at DESC, watches.id DESC`
            )
            .all()
            .map((row) => ({
                ...toWatch(row),
                owner: {
                    id: row.userId,
                    telegramId: row.telegramId,
                    username: row.username,
                    displayName: row.displayName,
                    photoUrl: row.photoUrl,
                    createdAt: row.userCreatedAt,
                    lastLoginAt: row.lastLoginAt,
                    joinedAt: row.joinedAt,
                    banned: row.banned === 1
                }
            }));
    }

    count(userId: number): number {
        return this.db
            .query<{ n: number }, [number]>(
                'SELECT COUNT(*) AS n FROM watches WHERE user_id = ?'
            )
            .get(userId)!.n;
    }

    // Adds the card, or, when the user watches it already, sets its price and renews it. What earlier checks found
    // is kept, so renewing doesn't announce the same offers again.
    save(
        userId: number,
        watch: NewWatch,
        now: number,
        expiresAt: number
    ): StoredWatch {
        return toWatch(
            this.db
                .query<WatchRow, Record<string, string | number | null>>(
                    `INSERT INTO watches (user_id, name, name_key, full_name, max_price, created_at, expires_at)
                     VALUES ($userId, $name, $nameKey, $fullName, $maxPrice, $now, $expiresAt)
                     ON CONFLICT (user_id, name_key) DO UPDATE SET
                         max_price = excluded.max_price,
                         expires_at = excluded.expires_at
                     RETURNING ${WATCH_COLUMNS}`
                )
                .get({ ...watch, userId, now, expiresAt })!
        );
    }

    // Watches saved before names were stored as Scryfall writes them kept the name as typed. Returns how many it
    // corrected; `name_key` is the same either way.
    correctNames(): number {
        const typed = this.db
            .query<{ id: number; name: string; fullName: string }, []>(
                'SELECT id, name, full_name AS fullName FROM watches'
            )
            .all()
            .flatMap(({ id, name, fullName }) => {
                const proper = properName(name, fullName);
                return proper === name ? [] : [{ id, proper }];
            });
        this.db.transaction(() => {
            for (const { id, proper } of typed)
                this.db.run('UPDATE watches SET name = ? WHERE id = ?', [
                    proper,
                    id
                ]);
        })();
        return typed.length;
    }

    remove(id: number, userId: number): boolean {
        return (
            this.db.run('DELETE FROM watches WHERE id = ? AND user_id = ?', [
                id,
                userId
            ]).changes > 0
        );
    }

    // Cards due a check: watched by someone whose watch is live (and who isn't banned), and not checked for them
    // after `checkedBefore`. The longest unchecked first, at most `limit`.
    due(now: number, checkedBefore: number, limit: number): WatchedCard[] {
        return this.db
            .query<WatchedCard, [number, number, number]>(
                `SELECT watches.name_key AS nameKey, MIN(watches.name) AS name,
                        MIN(watches.full_name) AS fullName
                 FROM watches JOIN users ON users.id = watches.user_id
                 WHERE watches.expires_at > ? AND users.banned = 0
                 GROUP BY watches.name_key
                 HAVING MIN(COALESCE(watches.checked_at, 0)) <= ?
                 ORDER BY MIN(COALESCE(watches.checked_at, 0)), MIN(watches.id)
                 LIMIT ?`
            )
            .all(now, checkedBefore, limit);
    }

    // Every card someone watches, live and not banned: what an in-memory shop is searched for.
    watched(now: number): WatchedCard[] {
        return this.db
            .query<WatchedCard, [number]>(
                `SELECT watches.name_key AS nameKey, MIN(watches.name) AS name,
                        MIN(watches.full_name) AS fullName
                 FROM watches JOIN users ON users.id = watches.user_id
                 WHERE watches.expires_at > ? AND users.banned = 0
                 GROUP BY watches.name_key
                 ORDER BY MIN(watches.id)`
            )
            .all(now);
    }

    // The live watches on a card, with their owners' Telegram ids: the chats the bot writes to.
    watchers(
        nameKey: string,
        now: number
    ): (StoredWatch & { telegramId: number })[] {
        return this.db
            .query<WatchRow & { telegramId: number }, [string, number]>(
                `SELECT ${WATCH_COLUMNS}, users.telegram_id AS telegramId
                 FROM watches JOIN users ON users.id = watches.user_id
                 WHERE watches.name_key = ? AND watches.expires_at > ? AND users.banned = 0
                 ORDER BY watches.id`
            )
            .all(nameKey, now)
            .map((row) => ({ ...toWatch(row), telegramId: row.telegramId }));
    }

    // A check's outcome for one watch: the offers announced so far and those in stock, and whether its owner was told of
    // any now. `full`: every shop was searched, so it counts as the watch's check; one shop's (Magic World's snapshot)
    // leaves checkedAt.
    checked(
        id: number,
        { seen, stock }: { seen: Seen; stock: Stock },
        now: number,
        notified: boolean,
        full = true
    ) {
        this.db.run(
            `UPDATE watches SET seen = ?, stock = ?,
                 checked_at = CASE WHEN ? THEN ? ELSE checked_at END,
                 notified_at = CASE WHEN ? THEN ? ELSE notified_at END
             WHERE id = ?`,
            [
                JSON.stringify(seen),
                JSON.stringify(stock),
                full ? 1 : 0,
                now,
                notified ? 1 : 0,
                now,
                id
            ]
        );
    }

    // Deletes watches that expired before `before`; the caller leaves their owners time to see and renew them.
    purgeExpired(before: number): number {
        return this.db.run('DELETE FROM watches WHERE expires_at <= ?', [
            before
        ]).changes;
    }
}
