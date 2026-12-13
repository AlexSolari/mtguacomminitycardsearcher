import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { UserStore } from '@/server/auth/user-store';
import { openTestDatabase } from '../test-database';

const profile = { telegramId: 1001, username: 'trader', displayName: 'Trader' };

describe('UserStore', () => {
    let db: Database;
    let users: UserStore;
    beforeEach(() => {
        db = openTestDatabase();
        users = new UserStore(db);
    });

    test('the first sign-in creates the user; later ones take their current username and name', () => {
        const first = users.login(profile, 1000);
        expect(first).toEqual({
            id: expect.any(Number),
            telegramId: 1001,
            username: 'trader',
            displayName: 'Trader',
            photoUrl: null,
            createdAt: 1000,
            lastLoginAt: 1000,
            joinedAt: 1000,
            banned: false
        });
        const again = users.login(
            { ...profile, username: 'renamed', displayName: 'New Name' },
            2000
        );
        expect(again).toEqual({
            ...first,
            username: 'renamed',
            displayName: 'New Name',
            lastLoginAt: 2000
        });
        expect(users.get(first.id)).toEqual(again);
        expect(users.login({ ...profile, telegramId: 1002 }, 3000).id).not.toBe(
            first.id
        );
    });

    test("each sign-in takes the user's current photo, and none clears it", () => {
        const photo = 'https://cdn4.telesco.pe/file/a.jpg';
        const user = users.login({ ...profile, photoUrl: photo }, 1000);
        expect(user.photoUrl).toBe(photo);
        expect(
            users.login({ ...profile, photoUrl: null }, 2000).photoUrl
        ).toBeNull();
        expect(users.get(user.id)?.photoUrl).toBeNull();
    });

    test('get: an unknown id is null', () => {
        expect(users.get(42)).toBeNull();
    });

    test('a session finds its user until it expires or ends', () => {
        const user = users.login(profile, 0);
        users.startSession('hash-a', user.id, 5000);
        users.startSession('hash-b', user.id, 9000);
        expect(users.sessionUser('hash-a', 4999)).toEqual(user);
        expect(users.sessionUser('hash-a', 5000)).toBeNull();
        expect(users.sessionUser('unknown', 0)).toBeNull();
        users.endSession('hash-b');
        expect(users.sessionUser('hash-b', 0)).toBeNull();
    });

    test('purgeSessions drops the expired ones only', () => {
        const user = users.login(profile, 0);
        users.startSession('old', user.id, 1000);
        users.startSession('new', user.id, 3000);
        expect(users.purgeSessions(2000)).toBe(1);
        expect(users.sessionUser('new', 2000)?.id).toBe(user.id);
    });

    test('a ban ends their sessions and keeps them out; lifting it lets them sign in again', () => {
        const user = users.login(profile, 0);
        users.startSession('hash', user.id, 9000);
        expect(users.setBanned(user.id, true)).toBe(true);
        expect(users.sessionUser('hash', 0)).toBeNull();
        expect(users.login(profile, 1).banned).toBe(true);
        users.startSession('hash2', user.id, 9000);
        expect(users.sessionUser('hash2', 0)).toBeNull();

        expect(users.setBanned(user.id, false)).toBe(true);
        expect(users.sessionUser('hash2', 0)?.banned).toBe(false);
        expect(users.setBanned(42, true)).toBe(false);
    });

    test('sellers: every user with their lists counted by state, most recently signed in first', () => {
        const a = users.login(profile, 100);
        const b = users.login(
            { telegramId: 2, username: 'other', displayName: 'Other' },
            200
        );
        users.setUsdRate(a.id, 41);
        const list = (ref: string, status: string) =>
            db.run(
                `INSERT INTO lists (user_id, source, ref, status, created_at) VALUES (?, 'manabox', ?, ?, 0)`,
                [a.id, ref, status]
            );
        list('1', 'approved');
        list('2', 'approved');
        list('3', 'pending');
        list('4', 'rejected');
        users.setBanned(b.id, true);
        expect(users.sellers()).toEqual([
            {
                ...users.get(b.id)!,
                usdRate: null,
                pending: 0,
                approved: 0,
                rejected: 0,
                watches: 0
            },
            {
                ...users.get(a.id)!,
                usdRate: 41,
                pending: 1,
                approved: 2,
                rejected: 1,
                watches: 0
            }
        ]);
        expect(users.sellers()[0]?.banned).toBe(true);
    });

    test('sellers include buyers who only watch cards, with their watches counted', () => {
        const watch = (userId: number, key: string) =>
            db.run(
                `INSERT INTO watches (user_id, name, name_key, full_name, created_at, expires_at)
                 VALUES (?, ?, ?, ?, 0, 1)`,
                [userId, key, key, key]
            );
        const buyer = users.login(
            { telegramId: 1, username: 'buyer', displayName: 'Buyer' },
            100
        );
        const trader = users.login(
            { telegramId: 2, username: 'trader', displayName: 'Trader' },
            200
        );
        const newcomer = users.login(
            { telegramId: 3, username: 'new', displayName: 'New' },
            300
        );
        watch(buyer.id, 'sol ring');
        watch(buyer.id, 'opt');
        watch(trader.id, 'sol ring');
        // two lists: the watches aren't counted once per list
        for (const ref of ['x', 'y'])
            db.run(
                `INSERT INTO lists (user_id, source, ref, created_at) VALUES (?, 'manabox', ?, 0)`,
                [trader.id, ref]
            );
        expect(
            users.sellers().map((s) => [s.username, s.pending, s.watches])
        ).toEqual([
            [newcomer.username, 0, 0],
            [trader.username, 2, 1],
            [buyer.username, 0, 2]
        ]);
    });

    test('remove deletes the user with their sessions and lists', () => {
        const user = users.login(profile, 0);
        users.startSession('hash', user.id, 9000);
        db.run(
            `INSERT INTO lists (user_id, source, ref, created_at) VALUES (?, 'manabox', 'abc', 0)`,
            [user.id]
        );
        expect(users.remove(user.id, 500)).toBe(true);
        expect(users.get(user.id)).toBeNull();
        expect(db.query('SELECT * FROM sessions').all()).toEqual([]);
        expect(db.query('SELECT * FROM lists').all()).toEqual([]);
        expect(users.remove(user.id)).toBe(false);
        // so a chat import doesn't add them back (ADR 0015)
        expect(db.query('SELECT * FROM import_optouts').all()).toEqual([
            { telegram_id: 1001, created_at: 500 }
        ]);
    });

    test("a user made from a chat post joins at their first sign-in, and is listed after those who've signed in", () => {
        db.run(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (1001, 'poster', 'Poster', 900, 900)`
        );
        const other = users.login({ ...profile, telegramId: 1002 }, 100);
        expect(users.sellers().map((s) => [s.username, s.joinedAt])).toEqual([
            ['trader', 100],
            ['poster', null]
        ]);
        const joined = users.login(profile, 2000);
        expect(joined).toMatchObject({
            username: 'trader',
            createdAt: 900,
            joinedAt: 2000
        });
        expect(users.login(profile, 3000).joinedAt).toBe(2000);
        expect(users.sellers().map((s) => s.id)).toEqual([joined.id, other.id]);
    });
});
