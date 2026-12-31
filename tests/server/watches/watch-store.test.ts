import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { UserStore, type User } from '@/server/auth/user-store';
import { WatchStore, type NewWatch } from '@/server/watches/watch-store';
import { openTestDatabase } from '../test-database';

const solRing: NewWatch = {
    name: 'Sol Ring',
    nameKey: 'sol ring',
    fullName: 'Sol Ring',
    maxPrice: null
};
const bonecrusher: NewWatch = {
    name: 'Bonecrusher Giant',
    nameKey: 'bonecrusher giant',
    fullName: 'Bonecrusher Giant // Stomp',
    maxPrice: 300
};

describe('WatchStore', () => {
    let db: Database;
    let users: UserStore;
    let watches: WatchStore;
    let alice: User;
    let bob: User;
    beforeEach(() => {
        db = openTestDatabase();
        users = new UserStore(db);
        watches = new WatchStore(db);
        alice = users.login(
            { telegramId: 11, username: 'alice', displayName: 'Alice' },
            0
        );
        bob = users.login(
            { telegramId: 22, username: 'bob', displayName: 'Bob' },
            0
        );
    });

    test('names saved as typed are corrected to Scryfall’s, once', () => {
        const typed = { ...solRing, name: '!!!sol ring???' };
        const { id } = watches.save(alice.id, typed, 10, 100);
        watches.save(bob.id, solRing, 10, 100);
        watches.save(
            bob.id,
            { ...bonecrusher, name: 'STOMP', nameKey: 'stomp' },
            20,
            100
        );
        expect(watches.correctNames()).toBe(2);
        expect(watches.ofUser(alice.id)).toMatchObject([
            { id, card: 'Sol Ring', nameKey: 'sol ring' }
        ]);
        expect(watches.ofUser(bob.id).map((w) => w.card)).toEqual([
            'Stomp',
            'Sol Ring'
        ]);
        expect(watches.correctNames()).toBe(0);
    });

    test('saves a watch, and saving it again sets its price and renews it without forgetting what was seen', () => {
        const added = watches.save(alice.id, solRing, 10, 100);
        expect(added).toEqual({
            id: expect.any(Number),
            userId: alice.id,
            card: 'Sol Ring',
            nameKey: 'sol ring',
            fullName: 'Sol Ring',
            maxPrice: null,
            createdAt: 10,
            expiresAt: 100,
            checkedAt: null,
            notifiedAt: null,
            seen: {},
            stock: {}
        });
        watches.checked(
            added.id,
            { seen: { a: 30 }, stock: { a: [30] } },
            20,
            true
        );
        const renewed = watches.save(
            alice.id,
            { ...solRing, maxPrice: 50 },
            30,
            300
        );
        expect(renewed).toEqual({
            ...added,
            maxPrice: 50,
            expiresAt: 300,
            checkedAt: 20,
            notifiedAt: 20,
            seen: { a: 30 },
            stock: { a: [30] }
        });
        expect(watches.count(alice.id)).toBe(1);
    });

    test("lists a user's own watches, newest first", () => {
        const first = watches.save(alice.id, solRing, 10, 100);
        const second = watches.save(alice.id, bonecrusher, 20, 100);
        watches.save(bob.id, solRing, 30, 100);
        expect(watches.ofUser(alice.id).map((w) => w.id)).toEqual([
            second.id,
            first.id
        ]);
        expect(watches.count(bob.id)).toBe(1);
    });

    test('removes only its owner’s watch', () => {
        const watch = watches.save(alice.id, solRing, 10, 100);
        expect(watches.remove(watch.id, bob.id)).toBe(false);
        expect(watches.remove(watch.id, alice.id)).toBe(true);
        expect(watches.ofUser(alice.id)).toEqual([]);
    });

    const nothing = { seen: {}, stock: {} };

    test('a card watched by several users is due once, until all their watches on it are checked', () => {
        const a = watches.save(alice.id, solRing, 10, 1000);
        const b = watches.save(bob.id, solRing, 10, 1000);
        watches.save(alice.id, bonecrusher, 10, 1000);
        expect(watches.due(100, 50, 10)).toEqual([
            { nameKey: 'sol ring', name: 'Sol Ring', fullName: 'Sol Ring' },
            {
                nameKey: 'bonecrusher giant',
                name: 'Bonecrusher Giant',
                fullName: 'Bonecrusher Giant // Stomp'
            }
        ]);
        watches.checked(a.id, nothing, 60, false);
        // bob's watch on it is still unchecked
        expect(watches.due(100, 50, 10).map((c) => c.nameKey)).toEqual([
            'sol ring',
            'bonecrusher giant'
        ]);
        watches.checked(b.id, nothing, 60, false);
        expect(watches.due(100, 50, 10).map((c) => c.nameKey)).toEqual([
            'bonecrusher giant'
        ]);
        expect(watches.due(100, 50, 1)).toHaveLength(1);
    });

    test('expired watches and banned users’ watches are neither due nor told', () => {
        watches.save(alice.id, solRing, 10, 100);
        const watch = watches.save(bob.id, bonecrusher, 10, 1000);
        users.setBanned(bob.id, true);
        expect(watches.due(100, 50, 10)).toEqual([]);
        expect(watches.watchers('sol ring', 100)).toEqual([]);
        expect(watches.watchers('bonecrusher giant', 100)).toEqual([]);
        users.setBanned(bob.id, false);
        expect(watches.watchers('bonecrusher giant', 100)).toEqual([
            { ...watch, telegramId: 22 }
        ]);
    });

    test('a check records what it found, and the time of a message only when one was sent', () => {
        const watch = watches.save(alice.id, solRing, 10, 1000);
        watches.checked(
            watch.id,
            { seen: { x: 10 }, stock: { x: [10, 12], y: [null] } },
            20,
            false
        );
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            checkedAt: 20,
            notifiedAt: null,
            seen: { x: 10 },
            stock: { x: [10, 12], y: [null] }
        });
        watches.checked(
            watch.id,
            { seen: { y: null }, stock: { y: [null] } },
            30,
            true
        );
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            checkedAt: 30,
            notifiedAt: 30,
            seen: { y: null },
            stock: { y: [null] }
        });
    });

    test('watched lists every live card once; a one-shop check leaves checkedAt', () => {
        const a = watches.save(alice.id, solRing, 10, 1000);
        watches.save(bob.id, solRing, 20, 1000);
        watches.save(bob.id, bonecrusher, 30, 50);
        expect(watches.watched(100)).toEqual([
            { nameKey: 'sol ring', name: 'Sol Ring', fullName: 'Sol Ring' }
        ]);
        watches.checked(
            a.id,
            { seen: { x: 10 }, stock: { x: [10] } },
            200,
            true,
            false
        );
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            seen: { x: 10 },
            checkedAt: null,
            notifiedAt: 200
        });
    });

    test('purges watches that expired before a time, and deleting a user deletes theirs', () => {
        watches.save(alice.id, solRing, 10, 100);
        watches.save(alice.id, bonecrusher, 10, 500);
        watches.save(bob.id, solRing, 10, 500);
        expect(watches.purgeExpired(200)).toBe(1);
        expect(watches.ofUser(alice.id).map((w) => w.card)).toEqual([
            'Bonecrusher Giant'
        ]);
        users.remove(bob.id);
        expect(watches.count(bob.id)).toBe(0);
    });
});
