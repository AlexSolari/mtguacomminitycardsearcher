import { describe, expect, test } from 'bun:test';
import {
    findWipe,
    PICK_GUARD_MIN,
    WIPE_GUARD_MIN
} from '@/server/lists/wipe-guard';

const post = (channel: string, i: number) => `https://t.me/${channel}/${i}`;
const offers = (channel: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
        channel,
        postUrl: post(channel, i)
    }));
const picks = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
        post: post('sales', 100 + i),
        caption: `card ${i}`
    }));
const unclear = (from: ReturnType<typeof picks>) =>
    from.map((p) => ({ postUrl: p.post, caption: p.caption }));

describe('findWipe, offers', () => {
    test('a channel losing over half is a wipe; losing half is not', () => {
        const stored = new Map([['sales', WIPE_GUARD_MIN]]);
        const has = (n: number) =>
            findWipe(stored, [], { offers: offers('sales', n), unclear: [] });
        expect(has(WIPE_GUARD_MIN / 2)).toBeNull();
        expect(has(WIPE_GUARD_MIN / 2 - 1)).toEqual({
            lost: 'offers',
            channel: 'sales',
            stored: WIPE_GUARD_MIN,
            incoming: WIPE_GUARD_MIN / 2 - 1
        });
    });

    test('a small channel may sell out while others keep their stock', () => {
        const stored = new Map([
            ['small', WIPE_GUARD_MIN - 1],
            ['sales', 20]
        ]);
        expect(
            findWipe(stored, [], { offers: offers('sales', 20), unclear: [] })
        ).toBeNull();
    });

    test('small channels emptied together are a wipe, and another’s new offers don’t hide it', () => {
        const stored = new Map([
            ['one', 6],
            ['two', 6]
        ]);
        expect(
            findWipe(stored, [], { offers: offers('new', 50), unclear: [] })
        ).toEqual({ lost: 'offers', channel: null, stored: 12, incoming: 0 });
        expect(
            findWipe(stored, [], { offers: offers('one', 50), unclear: [] })
        ).toBeNull();
    });

    test('nothing stored, nothing to lose', () => {
        expect(findWipe(new Map(), [], { offers: [], unclear: [] })).toBeNull();
    });
});

describe('findWipe, moderators’ picks', () => {
    const none = new Map<string, number>();

    test('losing over half is a wipe; fewer than PICK_GUARD_MIN may go', () => {
        const all = picks(PICK_GUARD_MIN);
        expect(findWipe(none, all, { offers: [], unclear: [] })).toEqual({
            lost: 'picks',
            channel: null,
            stored: PICK_GUARD_MIN,
            incoming: 0
        });
        expect(
            findWipe(none, all, { offers: [], unclear: unclear(all.slice(1)) })
        ).toBeNull();
        expect(
            findWipe(none, all.slice(1), { offers: [], unclear: [] })
        ).toBeNull();
    });

    test('an edited caption loses the pick; a post the bot now reads doesn’t count as lost', () => {
        const all = picks(4);
        const edited = unclear(all).map((u) => ({ ...u, caption: 'sold' }));
        expect(
            findWipe(none, all, { offers: [], unclear: edited })
        ).toMatchObject({ lost: 'picks', incoming: 0 });
        expect(
            findWipe(none, all, {
                offers: all.map((p) => ({ channel: 'sales', postUrl: p.post })),
                unclear: []
            })
        ).toBeNull();
    });
});
