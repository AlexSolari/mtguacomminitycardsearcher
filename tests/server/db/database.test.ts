import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import {
    databasePath,
    migrate,
    MIGRATIONS,
    openDatabase
} from '@/server/db/database';
import { captureLogs } from '../capture-logs';

const logs = captureLogs();
const version = (db: Database) =>
    db.query<{ user_version: number }, []>('PRAGMA user_version').get()!
        .user_version;
// ours, without SQLite's own (sqlite_sequence)
const tables = (db: Database) =>
    db
        .query<{ name: string }, []>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all()
        .map((t) => t.name);

describe('openDatabase', () => {
    test('a new database gets the whole schema, with foreign keys enforced', () => {
        const db = openDatabase(':memory:');
        expect(version(db)).toBe(MIGRATIONS.length);
        expect(tables(db)).toEqual([
            'api_calls',
            'card_prices',
            'channel_offers',
            'channel_picks',
            'channel_unclear',
            'channels',
            'clicks',
            'deleted_lists',
            'import_optouts',
            'list_cards',
            'lists',
            'searches',
            'sessions',
            'users',
            'watches'
        ]);
        expect(
            db.query<{ foreign_keys: number }, []>('PRAGMA foreign_keys').get()
        ).toEqual({ foreign_keys: 1 });
        expect(() =>
            db.run(
                'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
                ['h', 999, 1]
            )
        ).toThrow(/FOREIGN KEY/);
    });

    const dir = mkdtempSync(join(tmpdir(), 'cardsearcher-db-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    test("a file database: its folder is created, it's in WAL mode, and reopening it keeps the data", () => {
        const path = join(dir, 'nested', 'test.db');
        const db = openDatabase(path);
        expect(
            db.query<{ journal_mode: string }, []>('PRAGMA journal_mode').get()
        ).toEqual({ journal_mode: 'wal' });
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (1, 'trader', 'Trader', 0, 0)`
        );
        db.close();

        const reopened = openDatabase(path);
        expect(version(reopened)).toBe(MIGRATIONS.length);
        expect(reopened.query('SELECT username FROM users').all()).toEqual([
            { username: 'trader' }
        ]);
        reopened.close();
    });
});

describe('migrate', () => {
    const steps = [
        'CREATE TABLE a (x INTEGER) STRICT;',
        'CREATE TABLE b (y TEXT) STRICT; INSERT INTO a VALUES (1);'
    ];

    test('runs only the migrations the database is missing, logging each', () => {
        const db = new Database(':memory:');
        migrate(db, steps.slice(0, 1));
        expect(version(db)).toBe(1);
        migrate(db, steps);
        expect(version(db)).toBe(2);
        expect(tables(db)).toEqual(['a', 'b']);
        expect(db.query('SELECT x FROM a').all()).toEqual([{ x: 1 }]);
        migrate(db, steps);
        expect(
            logs
                .filter((l) => l.message === 'database migrated')
                .map((l) => l.version)
        ).toEqual([1, 2]);
    });

    test('a failing migration is rolled back whole', () => {
        const db = new Database(':memory:');
        expect(() =>
            migrate(db, ['CREATE TABLE a (x INTEGER); NOT SQL;'])
        ).toThrow();
        expect(version(db)).toBe(0);
        expect(tables(db)).toEqual([]);
    });

    test('migration 2 rebuilds lists for Moxfield, keeping every list and its cards', () => {
        const db = new Database(':memory:', { strict: true });
        db.run('PRAGMA foreign_keys = ON');
        migrate(db, MIGRATIONS.slice(0, 1));
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (1, 'trader', 'Trader', 0, 0)`
        );
        db.run(
            `INSERT INTO lists (user_id, source, ref, status, created_at, next_fetch_at)
             VALUES (1, 'manabox', 'abc', 'approved', 5, 10)`
        );
        db.run(
            `INSERT INTO list_cards (list_id, name, name_key, quantity, finish)
             VALUES (1, 'Sol Ring', 'sol ring', 2, 'nonfoil')`
        );
        expect(() =>
            db.run(
                `INSERT INTO lists (user_id, source, ref, created_at) VALUES (1, 'moxfield', 'x', 0)`
            )
        ).toThrow(/CHECK/);

        migrate(db);
        expect(version(db)).toBe(MIGRATIONS.length);
        expect(
            db
                .query(
                    'SELECT id, source, ref, status, next_fetch_at FROM lists'
                )
                .all()
        ).toEqual([
            {
                id: 1,
                source: 'manabox',
                ref: 'abc',
                status: 'approved',
                next_fetch_at: 10
            }
        ]);
        expect(db.query('SELECT list_id, name FROM list_cards').all()).toEqual([
            { list_id: 1, name: 'Sol Ring' }
        ]);
        db.run(
            `INSERT INTO lists (user_id, source, ref, created_at) VALUES (1, 'moxfield', 'x', 0)`
        );
        expect(() =>
            db.run(
                `INSERT INTO lists (user_id, source, ref, created_at) VALUES (1, 'archidekt', 'y', 0)`
            )
        ).toThrow(/CHECK/);
        expect(
            db
                .query<{ name: string }, []>(
                    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'lists' AND sql IS NOT NULL ORDER BY name"
                )
                .all()
                .map((i) => i.name)
        ).toEqual(['lists_due', 'lists_user']);
        // foreign keys are back on, and still cascade to the rebuilt table's cards
        expect(
            db.query<{ foreign_keys: number }, []>('PRAGMA foreign_keys').get()
        ).toEqual({ foreign_keys: 1 });
        db.run('DELETE FROM users');
        expect(db.query('SELECT * FROM list_cards').all()).toEqual([]);
    });

    test('migration 5: users who signed in before it have joined, and lists keep no chat post', () => {
        const db = new Database(':memory:', { strict: true });
        migrate(db, MIGRATIONS.slice(0, 4));
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (1, 'trader', 'Trader', 7, 9)`
        );
        db.run(
            `INSERT INTO lists (user_id, source, ref, created_at) VALUES (1, 'manabox', 'abc', 8)`
        );
        migrate(db);
        expect(db.query('SELECT joined_at FROM users').get()).toEqual({
            joined_at: 7
        });
        expect(
            db.query('SELECT post_url, chat_title, posted_at FROM lists').get()
        ).toEqual({ post_url: null, chat_title: null, posted_at: null });
    });

    test('migration 12 lets a user have no username, keeping every user and what is theirs (ADR 0024)', () => {
        const db = new Database(':memory:', { strict: true });
        db.run('PRAGMA foreign_keys = ON');
        migrate(db, MIGRATIONS.slice(0, 11));
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at, usd_rate, joined_at, photo_url)
             VALUES (1, 'trader', 'Trader', 7, 9, 41.5, 7, 'https://t.me/i/p.jpg')`
        );
        db.run(
            `INSERT INTO lists (user_id, source, ref, created_at) VALUES (1, 'manabox', 'abc', 8)`
        );
        expect(() =>
            db.run(
                `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
                 VALUES (2, NULL, 'Anon', 0, 0)`
            )
        ).toThrow(/NOT NULL/);

        migrate(db);
        expect(db.query('SELECT * FROM users').all()).toEqual([
            {
                id: 1,
                telegram_id: 1,
                username: 'trader',
                display_name: 'Trader',
                created_at: 7,
                last_login_at: 9,
                banned: 0,
                usd_rate: 41.5,
                joined_at: 7,
                photo_url: 'https://t.me/i/p.jpg'
            }
        ]);
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (2, NULL, 'Anon', 0, 0)`
        );
        // the lists still belong to their user, and still go with them
        db.run('DELETE FROM users WHERE id = 1');
        expect(db.query('SELECT * FROM lists').all()).toEqual([]);
    });

    test('migration 14 stops ids from being given out again, keeping every row and its id (ADR 0006)', () => {
        const db = new Database(':memory:', { strict: true });
        db.run('PRAGMA foreign_keys = ON');
        migrate(db, MIGRATIONS.slice(0, 13));
        const addUser = (telegramId: number) =>
            db
                .query<{ id: number }, [number]>(
                    `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at, banned, usd_rate,
                                        joined_at, photo_url)
                     VALUES (?, 'trader', 'Trader', 7, 9, 1, 41.5, 8, 'https://t.me/i/p.jpg') RETURNING id`
                )
                .get(telegramId)!.id;
        const addList = (userId: number, ref: string) =>
            db
                .query<{ id: number }, [number, string]>(
                    `INSERT INTO lists (user_id, source, ref, title, status, created_at, reviewed_at, edited_at, fetched_at,
                                        next_fetch_at, last_error, failures, card_count, usd_rate, post_url, chat_title,
                                        posted_at)
                     VALUES (?, 'moxfield', ?, 'Sale', 'approved', 1, 2, 3, 4, 5, 'unavailable', 6, 7, 42.5,
                             'https://t.me/chat/1', 'Chat', 8) RETURNING id`
                )
                .get(userId, ref)!.id;
        const addWatch = (userId: number, name: string) =>
            db
                .query<{ id: number }, [number, string, string, string]>(
                    `INSERT INTO watches (user_id, name, name_key, full_name, max_price, created_at, expires_at, checked_at,
                                          notified_at, seen)
                     VALUES (?, ?, ?, ?, 100, 1, 2, 3, 4, '{"a":5}') RETURNING id`
                )
                .get(userId, name, name, name)!.id;
        const all = () =>
            [
                'users',
                'sessions',
                'lists',
                'list_cards',
                'watches',
                'deleted_lists'
            ].map((t) => db.query(`SELECT * FROM ${t}`).all());

        const user = addUser(1);
        db.run(`INSERT INTO sessions VALUES ('hash', ?, 99)`, [user]);
        db.run(`INSERT INTO deleted_lists VALUES (?, 'manabox', 'x', 1)`, [
            user
        ]);
        // a gap in the ids, which must survive too
        const first = addList(user, 'a');
        const list = addList(user, 'b');
        db.run('DELETE FROM lists WHERE id = ?', [first]);
        db.run(
            `INSERT INTO list_cards (list_id, name, name_key, quantity, finish)
             VALUES (?, 'Sol Ring', 'sol ring', 2, 'nonfoil')`,
            [list]
        );
        const watch = addWatch(user, 'sol ring');
        const before = all();
        const indexes = () =>
            db
                .query(
                    "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name"
                )
                .all();
        const indexesBefore = indexes();

        migrate(db, MIGRATIONS.slice(0, 14));
        expect(all()).toEqual(before);
        expect(indexes()).toEqual(indexesBefore);

        // the newest row of each deleted: the next one gets a new id
        db.run('DELETE FROM watches WHERE id = ?', [watch]);
        expect(addWatch(user, 'opt')).toBe(watch + 1);
        db.run('DELETE FROM lists WHERE id = ?', [list]);
        expect(addList(user, 'c')).toBe(list + 1);
        db.run('DELETE FROM users WHERE id = ?', [user]);
        // everything of theirs still goes with them
        expect(all()).toEqual([[], [], [], [], [], []]);
        expect(addUser(2)).toBe(user + 1);
    });

    test('migration 15 starts each watch’s stock from what its last check found (ADR 0014)', () => {
        const db = new Database(':memory:', { strict: true });
        migrate(db, MIGRATIONS.slice(0, 14));
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (1, 'watcher', 'Watcher', 0, 0)`
        );
        const seen = {
            'gin|https://mtgin.example/a.b?c="d"||Lim-Dûl||NM|': 45,
            'traders|https://t.me/x|1|Sol Ring|||': null
        };
        for (const [name, value] of [
            ['sol ring', seen],
            ['opt', {}]
        ] as const)
            db.run(
                `INSERT INTO watches (user_id, name, name_key, full_name, created_at, expires_at, seen)
                 VALUES (1, ?1, ?1, ?1, 0, 1, ?2)`,
                [name, JSON.stringify(value)]
            );
        migrate(db);
        const rows = db
            .query<{ seen: string; stock: string }, []>(
                'SELECT seen, stock FROM watches ORDER BY id'
            )
            .all();
        expect(rows.map((r) => JSON.parse(r.seen))).toEqual([seen, {}]);
        expect(rows.map((r) => JSON.parse(r.stock))).toEqual([
            Object.fromEntries(Object.entries(seen).map(([k, p]) => [k, [p]])),
            {}
        ]);
    });

    test('a migration that leaves rows pointing at nothing is rolled back, foreign keys back as they were', () => {
        const db = new Database(':memory:');
        db.run('PRAGMA foreign_keys = ON');
        expect(() =>
            migrate(db, [
                `CREATE TABLE p (id INTEGER PRIMARY KEY);
                 CREATE TABLE c (p INTEGER REFERENCES p (id));
                 INSERT INTO c VALUES (7);`
            ])
        ).toThrow('Migration 1 left rows pointing at nothing');
        expect(version(db)).toBe(0);
        expect(tables(db)).toEqual([]);
        expect(
            db.query<{ foreign_keys: number }, []>('PRAGMA foreign_keys').get()
        ).toEqual({ foreign_keys: 1 });
    });

    test('a database newer than the code is refused', () => {
        const db = new Database(':memory:');
        migrate(db, steps);
        expect(() => migrate(db, steps.slice(0, 1))).toThrow(
            "Database schema is version 2, newer than this build's 1"
        );
    });
});

describe('databasePath', () => {
    test('DB_PATH when set', () => {
        expect(
            databasePath({ DB_PATH: '/data/x.db', NODE_ENV: 'production' })
        ).toBe('/data/x.db');
        expect(logs).toEqual([]);
    });

    test("a project file otherwise; in production that's worth a warning", () => {
        expect(databasePath({})).toBe('data/cardsearcher.db');
        expect(logs).toEqual([]);
        expect(databasePath({ NODE_ENV: 'production' })).toBe(
            'data/cardsearcher.db'
        );
        expect(logs.map((l) => [l.level, l.message])).toEqual([
            [
                'warn',
                "DB_PATH is not set, traders' data will not survive a redeploy"
            ]
        ]);
    });
});
