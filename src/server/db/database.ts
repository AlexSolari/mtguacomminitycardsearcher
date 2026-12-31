import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { logger } from '@/server/observability/logger';

// The app's own data: users, their sessions, traders' lists, card watches and cached card prices. SQLite in one
// file, which fits the single instance the app runs as (see AGENTS.md); on Railway the file lives on a volume
// (DB_PATH), or a redeploy would wipe it.

// Each entry moves the schema one version up (SQLite's user_version). Append new ones; never edit a shipped one.
// Times are ms since the epoch; booleans are 0/1.
export const MIGRATIONS = [
    `
    CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        telegram_id INTEGER NOT NULL UNIQUE,
        username TEXT NOT NULL,         -- without the @; the contact link is t.me/<username>
        display_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL,
        banned INTEGER NOT NULL DEFAULT 0
    ) STRICT;

    CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,    -- the cookie's token is never stored, only its hash
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX sessions_user ON sessions (user_id);

    CREATE TABLE lists (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK (source IN ('mtggoldfish', 'manabox')),
        ref TEXT NOT NULL,              -- the source's id for the list
        title TEXT,                     -- the list's name at the source, when it has one
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        edited_at INTEGER,              -- when the owner last changed it, when the source says (ManaBox)
        fetched_at INTEGER,             -- last successful refresh
        next_fetch_at INTEGER,          -- null unless approved
        last_error TEXT,
        failures INTEGER NOT NULL DEFAULT 0,  -- refreshes failed in a row
        card_count INTEGER NOT NULL DEFAULT 0, -- copies, all rows added up
        UNIQUE (source, ref)
    ) STRICT;
    CREATE INDEX lists_user ON lists (user_id);
    CREATE INDEX lists_due ON lists (next_fetch_at) WHERE status = 'approved';

    CREATE TABLE list_cards (
        list_id INTEGER NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,         -- normalize(name), what searches look up
        quantity INTEGER NOT NULL,
        finish TEXT NOT NULL CHECK (finish IN ('nonfoil', 'foil', 'etched')),
        set_code TEXT,
        collector_number TEXT,
        variant TEXT,
        scryfall_id TEXT,
        image TEXT,
        usd REAL,
        approx_price INTEGER NOT NULL DEFAULT 0 -- the price is for another printing than the seller's, maybe
    ) STRICT;
    CREATE INDEX list_cards_key ON list_cards (name_key);
    CREATE INDEX list_cards_list ON list_cards (list_id);

    CREATE TABLE card_prices (
        key TEXT PRIMARY KEY,           -- see PriceCache
        usd REAL,
        usd_foil REAL,
        usd_etched REAL,
        scryfall_id TEXT,
        image TEXT,
        fetched_at INTEGER NOT NULL
    ) STRICT;
    `,
    // Moxfield lists. SQLite can't change a CHECK in place, so the table is rebuilt, same columns in the same order
    // (ADR 0006).
    `
    CREATE TABLE lists_new (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK (source IN ('mtggoldfish', 'manabox', 'moxfield')),
        ref TEXT NOT NULL,
        title TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        edited_at INTEGER,
        fetched_at INTEGER,
        next_fetch_at INTEGER,
        last_error TEXT,
        failures INTEGER NOT NULL DEFAULT 0,
        card_count INTEGER NOT NULL DEFAULT 0,
        UNIQUE (source, ref)
    ) STRICT;
    INSERT INTO lists_new SELECT * FROM lists;
    DROP TABLE lists;
    ALTER TABLE lists_new RENAME TO lists;
    CREATE INDEX lists_user ON lists (user_id);
    CREATE INDEX lists_due ON lists (next_fetch_at) WHERE status = 'approved';
    `,
    // Sellers' exchange rates, UAH per USD: their offers show Scryfall's USD price converted at it. A list's own rate
    // overrides its owner's; null is none.
    `
    ALTER TABLE users ADD COLUMN usd_rate REAL CHECK (usd_rate IS NULL OR usd_rate > 0);
    ALTER TABLE lists ADD COLUMN usd_rate REAL CHECK (usd_rate IS NULL OR usd_rate > 0);
    `,
    // Card watches: a user is told in Telegram when a card turns up in stock (src/server/watches/).
    `
    CREATE TABLE watches (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        name TEXT NOT NULL,             -- what shops search for: Scryfall's name, the front face of a double-faced card
        name_key TEXT NOT NULL,         -- normalize(name): one check serves every user watching the card
        full_name TEXT NOT NULL,        -- Scryfall's name for the whole card, for APIs that match only that
        max_price INTEGER CHECK (max_price IS NULL OR max_price > 0), -- UAH
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        checked_at INTEGER,
        notified_at INTEGER,
        seen TEXT NOT NULL DEFAULT '{}', -- JSON: the offers last found, key → UAH price, so each is announced once
        UNIQUE (user_id, name_key)
    ) STRICT;
    CREATE INDEX watches_key ON watches (name_key);
    `,
    // Lists found in public Telegram trade chats (ADR 0015): a user row made from the poster's Telegram id, who owns
    // the lists once they sign in, and where each list was posted. Opt-outs keep the next import from adding someone
    // back.
    `
    ALTER TABLE users ADD COLUMN joined_at INTEGER; -- null: made from a chat post, never signed in
    UPDATE users SET joined_at = created_at;
    ALTER TABLE lists ADD COLUMN post_url TEXT;     -- the chat post that linked it: https://t.me/<chat>/<message>
    ALTER TABLE lists ADD COLUMN chat_title TEXT;
    ALTER TABLE lists ADD COLUMN posted_at INTEGER; -- the latest such post
    CREATE TABLE import_optouts (
        telegram_id INTEGER PRIMARY KEY,
        created_at INTEGER NOT NULL
    ) STRICT;
    `,
    // What was searched and opened, for the moderators' statistics (src/server/stats/). Nothing in a row says who:
    // no IP, visitor id or user (ADR 0016).
    `
    CREATE TABLE searches (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        name TEXT NOT NULL,             -- the card searched, as Scryfall names it
        name_key TEXT NOT NULL,         -- normalize(name)
        typed TEXT,                     -- as typed, when it was corrected
        known INTEGER NOT NULL,         -- the name was placed as a card (index or Scryfall)
        shops INTEGER NOT NULL,         -- shops with an exact fixed-price offer
        traders INTEGER NOT NULL,       -- traders' offers
        failed INTEGER NOT NULL,        -- shops that failed, so "none" may be incomplete
        min_price REAL                  -- the cheapest exact fixed price, UAH
    ) STRICT;
    CREATE INDEX searches_at ON searches (at);

    CREATE TABLE clicks (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        shop TEXT NOT NULL,
        card TEXT NOT NULL,             -- the card searched (SearchResult.card)
        name_key TEXT NOT NULL,         -- normalize(card), to match the card's searches
        offer_group TEXT NOT NULL,
        view TEXT NOT NULL,
        best INTEGER NOT NULL,
        price REAL
    ) STRICT;
    CREATE INDEX clicks_at ON clicks (at);
    CREATE INDEX clicks_key ON clicks (name_key, at);
    `,
    // The profile photo's link from the last sign-in, for the user's own avatar (ADR 0017); null for none, and for
    // users made from chat posts.
    `
    ALTER TABLE users ADD COLUMN photo_url TEXT;
    `,
    // Calls to paid APIs with a daily or monthly allowance (Crawlora's), one row per call, kept for the longest window
    // (src/server/outbound/api-quota.ts).
    `
    CREATE TABLE api_calls (
        service TEXT NOT NULL,
        at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX api_calls_at ON api_calls (service, at);
    `,
    // Single-card offers from public Telegram sale channels (ADR 0020). A channel waits for a moderator the first time
    // it appears; its offers and unclear posts are replaced by each good load of the chats' bot's feed.
    `
    CREATE TABLE channels (
        username TEXT PRIMARY KEY,      -- lower-case, without the @
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
        first_seen_at INTEGER NOT NULL,
        reviewed_at INTEGER
    ) STRICT;

    CREATE TABLE channel_offers (
        id INTEGER PRIMARY KEY,
        channel TEXT NOT NULL REFERENCES channels (username) ON DELETE CASCADE,
        post_url TEXT NOT NULL,
        name TEXT NOT NULL,             -- the card as the post wrote it
        card TEXT NOT NULL,             -- Scryfall's name for it (front face)
        name_key TEXT NOT NULL,         -- normalize(card)
        full_key TEXT NOT NULL,         -- normalize(Scryfall's name for the whole card)
        quantity INTEGER NOT NULL,
        price_uah INTEGER NOT NULL,     -- per copy
        foil INTEGER NOT NULL,
        language TEXT,                  -- two-letter code
        note TEXT,
        posted_at INTEGER NOT NULL,
        edited_at INTEGER
    ) STRICT;
    CREATE INDEX channel_offers_name ON channel_offers (name_key);
    CREATE INDEX channel_offers_full ON channel_offers (full_key);
    CREATE INDEX channel_offers_channel ON channel_offers (channel);

    CREATE TABLE channel_unclear (
        id INTEGER PRIMARY KEY,
        channel TEXT NOT NULL REFERENCES channels (username) ON DELETE CASCADE,
        post_url TEXT NOT NULL,
        caption TEXT NOT NULL,
        reason TEXT NOT NULL,
        posted_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX channel_unclear_channel ON channel_unclear (channel, posted_at);
    `,
    // The card's image, from Scryfall's default printing: a post has no scan of the card we can show.
    `
    ALTER TABLE channel_offers ADD COLUMN image TEXT;
    `,
    // A moderator's choice of card for an unclear post, kept across the feed's reloads for as long as the post stays
    // unclear (the pick is keyed by the post and its caption, as the feed gives them). Unclear posts that name the
    // card but whose name nothing could place keep what the post said of its price, to offer it to the moderator.
    `
    CREATE TABLE channel_picks (
        post_url TEXT NOT NULL,
        caption TEXT NOT NULL,          -- the unclear post's, which names which of the post's unclear parts this is
        channel TEXT NOT NULL REFERENCES channels (username) ON DELETE CASCADE,
        card TEXT NOT NULL,             -- Scryfall's name (front face)
        image TEXT,
        name_key TEXT NOT NULL,         -- normalize(card)
        full_key TEXT NOT NULL,         -- normalize(Scryfall's name for the whole card)
        quantity INTEGER NOT NULL,
        price_uah INTEGER NOT NULL,     -- per copy
        foil INTEGER NOT NULL,
        posted_at INTEGER NOT NULL,
        picked_at INTEGER NOT NULL,
        picked_by INTEGER NOT NULL,     -- the moderator's user id
        PRIMARY KEY (post_url, caption)
    ) STRICT;
    CREATE INDEX channel_picks_name ON channel_picks (name_key);
    CREATE INDEX channel_picks_full ON channel_picks (full_key);

    ALTER TABLE channel_unclear ADD COLUMN quantity INTEGER;
    ALTER TABLE channel_unclear ADD COLUMN price_uah INTEGER;
    ALTER TABLE channel_unclear ADD COLUMN foil INTEGER;
    `,
    // A user made from a chat post may have no username (ADR 0024); one who signs in always has one. SQLite can't
    // drop a NOT NULL in place, so the table is rebuilt, same columns in the same order (ADR 0006).
    `
    CREATE TABLE users_new (
        id INTEGER PRIMARY KEY,
        telegram_id INTEGER NOT NULL UNIQUE,
        username TEXT,                  -- without the @; the contact link is t.me/<username>; null: none known
        display_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL,
        banned INTEGER NOT NULL DEFAULT 0,
        usd_rate REAL CHECK (usd_rate IS NULL OR usd_rate > 0),
        joined_at INTEGER,
        photo_url TEXT
    ) STRICT;
    INSERT INTO users_new SELECT * FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;
    `,
    // Lists their owners deleted, so the chats' bot, which sends every post again each time, doesn't add them back
    // from an old one (ADR 0025).
    `
    CREATE TABLE deleted_lists (
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        ref TEXT NOT NULL,
        deleted_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, source, ref)
    ) STRICT;
    `,
    // AUTOINCREMENT, so a deleted row's id is never given to a new one: an open page or a running job may still hold
    // it (ADR 0006). It can't be added in place, so the tables are rebuilt, same columns in the same order.
    `
    CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telegram_id INTEGER NOT NULL UNIQUE,
        username TEXT,                  -- without the @; the contact link is t.me/<username>; null: none known
        display_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL,
        banned INTEGER NOT NULL DEFAULT 0,
        usd_rate REAL CHECK (usd_rate IS NULL OR usd_rate > 0),
        joined_at INTEGER,              -- null: made from a chat post, never signed in
        photo_url TEXT
    ) STRICT;
    INSERT INTO users_new SELECT * FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;

    CREATE TABLE lists_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK (source IN ('mtggoldfish', 'manabox', 'moxfield')),
        ref TEXT NOT NULL,              -- the source's id for the list
        title TEXT,                     -- the list's name at the source, when it has one
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        edited_at INTEGER,              -- when the owner last changed it, when the source says
        fetched_at INTEGER,             -- last successful refresh
        next_fetch_at INTEGER,          -- null unless approved
        last_error TEXT,
        failures INTEGER NOT NULL DEFAULT 0,  -- refreshes failed in a row
        card_count INTEGER NOT NULL DEFAULT 0, -- copies, all rows added up
        usd_rate REAL CHECK (usd_rate IS NULL OR usd_rate > 0), -- UAH per USD, over the owner's
        post_url TEXT,                  -- the chat post that linked it
        chat_title TEXT,
        posted_at INTEGER,              -- the latest such post
        UNIQUE (source, ref)
    ) STRICT;
    INSERT INTO lists_new SELECT * FROM lists;
    DROP TABLE lists;
    ALTER TABLE lists_new RENAME TO lists;
    CREATE INDEX lists_user ON lists (user_id);
    CREATE INDEX lists_due ON lists (next_fetch_at) WHERE status = 'approved';

    CREATE TABLE watches_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        name TEXT NOT NULL,             -- what shops search for: Scryfall's name, the front face of a double-faced card
        name_key TEXT NOT NULL,         -- normalize(name): one check serves every user watching the card
        full_name TEXT NOT NULL,        -- Scryfall's name for the whole card, for APIs that match only that
        max_price INTEGER CHECK (max_price IS NULL OR max_price > 0), -- UAH
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        checked_at INTEGER,
        notified_at INTEGER,
        seen TEXT NOT NULL DEFAULT '{}', -- JSON: the offers last found, key → UAH price, so each is announced once
        UNIQUE (user_id, name_key)
    ) STRICT;
    INSERT INTO watches_new SELECT * FROM watches;
    DROP TABLE watches;
    ALTER TABLE watches_new RENAME TO watches;
    CREATE INDEX watches_key ON watches (name_key);
    `,
    // What a watch's last check found, apart from what its owner was told of (`seen`): the two differ while the bot
    // can't write to them (ADR 0014). JSON: offer key → the UAH price of each such offer. Starts from `seen`.
    `
    ALTER TABLE watches ADD COLUMN stock TEXT NOT NULL DEFAULT '{}';
    UPDATE watches SET stock =
        (SELECT json_group_object(key, json_array(value)) FROM json_each(watches.seen));
    `
];

export function migrate(db: Database, migrations = MIGRATIONS) {
    const { user_version: version } = db
        .query<{ user_version: number }, []>('PRAGMA user_version')
        .get()!;
    // an older build refuses a newer file (ADR 0006)
    if (version > migrations.length)
        throw new Error(
            `Database schema is version ${version}, newer than this build's ${migrations.length}`
        );
    // Foreign keys off, or a rebuild's DROP TABLE would cascade; checked before each commit (ADR 0006).
    // The pragma can't change inside a transaction.
    const { foreign_keys: foreignKeys } = db
        .query<{ foreign_keys: number }, []>('PRAGMA foreign_keys')
        .get()!;
    db.run('PRAGMA foreign_keys = OFF');
    try {
        for (let v = version; v < migrations.length; v++) {
            db.transaction(() => {
                db.run(migrations[v]!);
                if (db.query('PRAGMA foreign_key_check').get())
                    throw new Error(
                        `Migration ${v + 1} left rows pointing at nothing`
                    );
                db.run(`PRAGMA user_version = ${v + 1}`);
            })();
            logger.info('database migrated', { version: v + 1 });
        }
    } finally {
        db.run(`PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`);
    }
}

export function openDatabase(path: string, migrations = MIGRATIONS): Database {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    const db = new Database(path, { create: true, strict: true });
    db.run('PRAGMA journal_mode = WAL');
    db.run('PRAGMA foreign_keys = ON');
    db.run('PRAGMA busy_timeout = 5000');
    migrate(db, migrations);
    return db;
}

export function databasePath(
    env: Record<string, string | undefined> = process.env
) {
    if (env.DB_PATH) return env.DB_PATH;
    if (env.NODE_ENV === 'production')
        logger.warn(
            "DB_PATH is not set, traders' data will not survive a redeploy"
        );
    return 'data/cardsearcher.db';
}
