import type { Database } from 'bun:sqlite';

// A trader, as Telegram identified them at their last sign-in.
export type User = {
    id: number;
    telegramId: number;
    username: string; // without the @
    displayName: string;
    photoUrl: string | null; // shown only to the user themself (ADR 0017)
    createdAt: number;
    lastLoginAt: number;
    joinedAt: number | null; // their first sign-in; null for a user made from a chat post (ADR 0015)
    banned: boolean;
};

// Any user, a chat poster without a username too (ADR 0024); a signed-in `User` always has one.
export type SellerRow = Omit<User, 'username'> & {
    username: string | null;
    usdRate: number | null;
    pending: number;
    approved: number;
    rejected: number;
    watches: number;
};

export type TelegramProfile = {
    telegramId: number;
    username: string;
    displayName: string;
    photoUrl?: string | null; // none when left out
};

type UserRow = Omit<User, 'banned'> & { banned: number };

const USER_COLUMNS = `
    users.id, users.telegram_id AS telegramId, users.username, users.display_name AS displayName,
    users.photo_url AS photoUrl, users.created_at AS createdAt, users.last_login_at AS lastLoginAt, users.joined_at AS joinedAt, users.banned`;

const toUser = (row: UserRow | null): User | null =>
    row && { ...row, banned: row.banned === 1 };

// Users and their sign-in sessions. A session is stored by its token's hash (see the auth routes), so a leaked
// database holds no usable session.
export class UserStore {
    constructor(private readonly db: Database) {}

    // Records a sign-in: creates the user on their first one, otherwise takes Telegram's current username, name
    // and photo (none clears it). A user made from a chat post joins now, and so owns the lists found in their posts (ADR 0015). A banned
    // user is still returned (with `banned`), for the caller to turn away.
    login(profile: TelegramProfile, now = Date.now()): User {
        return toUser(
            this.db
                .query<UserRow, Record<string, string | number | null>>(
                    `INSERT INTO users (telegram_id, username, display_name, photo_url, created_at, last_login_at, joined_at)
                     VALUES ($telegramId, $username, $displayName, $photoUrl, $now, $now, $now)
                     ON CONFLICT (telegram_id) DO UPDATE SET
                         username = excluded.username,
                         display_name = excluded.display_name,
                         photo_url = excluded.photo_url,
                         last_login_at = excluded.last_login_at,
                         joined_at = COALESCE(users.joined_at, excluded.joined_at)
                     RETURNING ${USER_COLUMNS}`
                )
                .get({ ...profile, photoUrl: profile.photoUrl ?? null, now })
        )!;
    }

    // Every user with how many lists they have in each state and how many cards they watch, most recently signed in
    // first, then those made from chat posts: the moderators' "Користувачі" tab, traders and buyers who only watch
    // cards alike.
    sellers(): SellerRow[] {
        return this.db
            .query<Omit<SellerRow, 'banned'> & { banned: number }, []>(
                `SELECT ${USER_COLUMNS}, users.usd_rate AS usdRate,
                        COUNT(CASE WHEN lists.status = 'pending' THEN 1 END) AS pending,
                        COUNT(CASE WHEN lists.status = 'approved' THEN 1 END) AS approved,
                        COUNT(CASE WHEN lists.status = 'rejected' THEN 1 END) AS rejected,
                        (SELECT COUNT(*) FROM watches WHERE watches.user_id = users.id) AS watches
                 FROM users LEFT JOIN lists ON lists.user_id = users.id
                 GROUP BY users.id
                 ORDER BY users.joined_at IS NULL, users.last_login_at DESC, users.id DESC`
            )
            .all()
            .map((row) => ({ ...row, banned: row.banned === 1 }));
    }

    get(id: number): User | null {
        return toUser(
            this.db
                .query<UserRow, [number]>(
                    `SELECT ${USER_COLUMNS} FROM users WHERE id = ?`
                )
                .get(id)
        );
    }

    // Deletes the user with their sessions and lists (the account deletion they can ask for, or a moderator's for
    // someone made from a chat post), and keeps the next chat import from adding them back (ADR 0015).
    remove(id: number, now = Date.now()): boolean {
        return this.db.transaction(() => {
            this.db.run(
                `INSERT INTO import_optouts (telegram_id, created_at)
                 SELECT telegram_id, ? FROM users WHERE id = ? ON CONFLICT DO NOTHING`,
                [now, id]
            );
            return (
                this.db.run('DELETE FROM users WHERE id = ?', [id]).changes > 0
            );
        })();
    }

    // The seller's exchange rate, UAH per USD, for their lists that have none of their own; null when unset.
    usdRate(id: number): number | null {
        return (
            this.db
                .query<{ usdRate: number | null }, [number]>(
                    'SELECT usd_rate AS usdRate FROM users WHERE id = ?'
                )
                .get(id)?.usdRate ?? null
        );
    }

    setUsdRate(id: number, rate: number | null) {
        this.db.run('UPDATE users SET usd_rate = ? WHERE id = ?', [rate, id]);
    }

    // A ban also ends their sessions; their lists stay out of search and aren't read while it lasts (see
    // ListStore.offers, due and refreshNow).
    setBanned(id: number, banned: boolean): boolean {
        return this.db.transaction(() => {
            const changed =
                this.db.run('UPDATE users SET banned = ? WHERE id = ?', [
                    banned ? 1 : 0,
                    id
                ]).changes > 0;
            if (changed && banned)
                this.db.run('DELETE FROM sessions WHERE user_id = ?', [id]);
            return changed;
        })();
    }

    startSession(tokenHash: string, userId: number, expiresAt: number) {
        this.db.run(
            'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
            [tokenHash, userId, expiresAt]
        );
    }

    sessionUser(tokenHash: string, now = Date.now()): User | null {
        return toUser(
            this.db
                .query<UserRow, [string, number]>(
                    `SELECT ${USER_COLUMNS} FROM sessions JOIN users ON users.id = sessions.user_id
                     WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.banned = 0`
                )
                .get(tokenHash, now)
        );
    }

    endSession(tokenHash: string) {
        this.db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
    }

    purgeSessions(now = Date.now()): number {
        return this.db.run('DELETE FROM sessions WHERE expires_at <= ?', [now])
            .changes;
    }
}
