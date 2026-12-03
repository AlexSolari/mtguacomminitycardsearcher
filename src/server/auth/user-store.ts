import type { Database } from 'bun:sqlite';

// A trader, as Telegram identified them at their last sign-in.
export type User = {
    id: number;
    telegramId: number;
    username: string; // without the @
    displayName: string;
    createdAt: number;
    lastLoginAt: number;
    banned: boolean;
};

export type SellerRow = User & {
    usdRate: number | null;
    pending: number;
    approved: number;
    rejected: number;
};

export type TelegramProfile = {
    telegramId: number;
    username: string;
    displayName: string;
};

type UserRow = Omit<User, 'banned'> & { banned: number };

const USER_COLUMNS = `
    users.id, users.telegram_id AS telegramId, users.username, users.display_name AS displayName,
    users.created_at AS createdAt, users.last_login_at AS lastLoginAt, users.banned`;

const toUser = (row: UserRow | null): User | null =>
    row && { ...row, banned: row.banned === 1 };

// Users and their sign-in sessions. A session is stored by its token's hash (see the auth routes), so a leaked
// database holds no usable session.
export class UserStore {
    constructor(private readonly db: Database) {}

    // Records a sign-in: creates the user on their first one, otherwise takes Telegram's current username and
    // name. A banned user is still returned (with `banned`), for the caller to turn away.
    login(profile: TelegramProfile, now = Date.now()): User {
        return toUser(
            this.db
                .query<UserRow, Record<string, string | number>>(
                    `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
                     VALUES ($telegramId, $username, $displayName, $now, $now)
                     ON CONFLICT (telegram_id) DO UPDATE SET
                         username = excluded.username,
                         display_name = excluded.display_name,
                         last_login_at = excluded.last_login_at
                     RETURNING ${USER_COLUMNS}`
                )
                .get({ ...profile, now })
        )!;
    }

    // Every user with how many lists they have in each state, most recently signed in first: the moderators'
    // "Продавці" tab. Buyers who only watch cards (they have watches and no lists) aren't sellers, and are left out;
    // someone signed in with neither may be a trader about to add a list.
    sellers(): SellerRow[] {
        return this.db
            .query<Omit<SellerRow, 'banned'> & { banned: number }, []>(
                `SELECT ${USER_COLUMNS}, users.usd_rate AS usdRate,
                        COUNT(CASE WHEN lists.status = 'pending' THEN 1 END) AS pending,
                        COUNT(CASE WHEN lists.status = 'approved' THEN 1 END) AS approved,
                        COUNT(CASE WHEN lists.status = 'rejected' THEN 1 END) AS rejected
                 FROM users LEFT JOIN lists ON lists.user_id = users.id
                 GROUP BY users.id
                 HAVING COUNT(lists.id) > 0
                     OR NOT EXISTS (SELECT 1 FROM watches WHERE watches.user_id = users.id)
                 ORDER BY users.last_login_at DESC, users.id DESC`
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

    // Deletes the user with their sessions and lists (the account deletion they can ask for).
    remove(id: number): boolean {
        return this.db.run('DELETE FROM users WHERE id = ?', [id]).changes > 0;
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
