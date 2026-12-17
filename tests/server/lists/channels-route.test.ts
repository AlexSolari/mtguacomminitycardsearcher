import { beforeEach, describe, expect, test } from 'bun:test';
import type { ModeratedChannel } from '@/shared/account';
import { ChannelStore } from '@/server/lists/channel-store';
import { channelsHandlers } from '@/server/lists/channels-route';
import { UserStore, type User } from '@/server/auth/user-store';
import { captureLogs } from '../capture-logs';
import { request, seedUsers, xUserAuth } from '../route-requests';
import { openTestDatabase } from '../test-database';

const logs = captureLogs();

describe('channel moderation routes', () => {
    let store: ChannelStore;
    let routes: ReturnType<typeof channelsHandlers>;
    let auth: ReturnType<typeof xUserAuth>;
    let alice: User;
    let mod: User;

    beforeEach(() => {
        const db = openTestDatabase();
        const users = new UserStore(db);
        ({ alice, mod } = seedUsers(users));
        store = new ChannelStore(db);
        auth = xUserAuth(users, (u) => u.id === mod.id);
        routes = channelsHandlers(store, auth, () => 42);
        store.replaceAll(
            [
                {
                    channel: 'mtg_tradepost',
                    channelTitle: 'MTG Tradepost',
                    postUrl: 'https://t.me/mtg_tradepost/1',
                    name: 'Sol Ring',
                    card: 'Sol Ring',
                    fullName: 'Sol Ring',
                    quantity: 1,
                    priceUah: 20,
                    foil: false,
                    language: null,
                    note: null,
                    image: null,
                    postedAt: 1,
                    editedAt: null
                }
            ],
            []
        );
        logs.length = 0;
    });

    const review = (user: User | null, username: string, body: unknown) =>
        routes.review(
            request(`/api/admin/channels/${username}`, user, { body }),
            username
        );

    test('needs a moderator', async () => {
        expect(
            (await routes.list(request('/api/admin/channels', alice))).status
        ).toBe(403);
        expect(
            (await routes.list(request('/api/admin/channels', null))).status
        ).toBe(401);
        expect(
            (await review(alice, 'mtg_tradepost', { status: 'approved' }))
                .status
        ).toBe(403);
        expect(store.channels()[0]!.status).toBe('pending');
    });

    test('lists the channels, uncached', async () => {
        const res = await routes.list(request('/api/admin/channels', mod));
        expect(res.headers.get('cache-control')).toBe('no-store');
        const body = (await res.json()) as ModeratedChannel[];
        expect(body).toMatchObject([
            { username: 'mtg_tradepost', status: 'pending', offers: 1 }
        ]);
    });

    test('approving puts the channel in search, rejecting takes it out; the username may be in any case', async () => {
        expect(
            (await review(mod, 'MTG_Tradepost', { status: 'approved' })).status
        ).toBe(204);
        expect(store.offers('Sol Ring')).toHaveLength(1);
        expect(
            logs.find((l) => l.message === 'channel reviewed')
        ).toMatchObject({
            channel: 'mtg_tradepost',
            status: 'approved',
            moderator: mod.id
        });
        expect(
            (await review(mod, 'mtg_tradepost', { status: 'rejected' })).status
        ).toBe(204);
        expect(store.offers('Sol Ring')).toEqual([]);
        expect(store.channels()[0]).toMatchObject({
            status: 'rejected',
            reviewedAt: 42
        });
    });

    test('the decision is dated by the clock', async () => {
        const request_ = request('/api/admin/channels/mtg_tradepost', mod, {
            body: { status: 'approved' }
        });
        const before = Date.now();
        await channelsHandlers(store, auth).review(request_, 'mtg_tradepost');
        expect(store.channels()[0]!.reviewedAt).toBeGreaterThanOrEqual(before);
    });

    test('an unknown status, channel or username is refused', async () => {
        expect(
            (await review(mod, 'mtg_tradepost', { status: 'pending' })).status
        ).toBe(400);
        expect((await review(mod, 'mtg_tradepost', {})).status).toBe(400);
        expect(
            (await review(mod, 'nobody_here', { status: 'approved' })).status
        ).toBe(404);
        expect((await review(mod, '../x', { status: 'approved' })).status).toBe(
            404
        );
    });
});
