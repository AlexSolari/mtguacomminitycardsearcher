import { beforeEach, describe, expect, test } from 'bun:test';
import type { ModeratedChannel } from '@/shared/account';
import { ChannelStore } from '@/server/lists/channel-store';
import { channelsHandlers } from '@/server/lists/channels-route';
import { UserStore, type User } from '@/server/auth/user-store';
import type { ListCard } from '@/server/lists/list-card';
import type { StoredCard } from '@/server/lists/list-store';
import type { ResolvedName } from '@/server/scryfall/name-resolver';
import { captureLogs } from '../capture-logs';
import { request, seedUsers, xUserAuth } from '../route-requests';
import { openTestDatabase } from '../test-database';

const logs = captureLogs();

describe('channel moderation routes', () => {
    let store: ChannelStore;
    let routes: ReturnType<typeof channelsHandlers>;
    let auth: ReturnType<typeof xUserAuth>;
    let resolved: (name: string) => ResolvedName;
    let image: string | null | Error;
    let priced: string[]; // the names an image was last asked for
    const picking = () => ({
        names: { resolve: async (name: string) => resolved(name) },
        images: {
            price: async (cards: ListCard[]) => {
                priced = cards.map((c) => c.name);
                const answer = image;
                if (answer instanceof Error) throw answer;
                return cards.map((c): StoredCard =>
                    answer ? { ...c, image: answer } : c
                );
            }
        }
    });
    let alice: User;
    let mod: User;

    beforeEach(() => {
        const db = openTestDatabase();
        const users = new UserStore(db);
        ({ alice, mod } = seedUsers(users));
        store = new ChannelStore(db);
        auth = xUserAuth(users, (u) => u.id === mod.id);
        resolved = (name) =>
            name === 'Sol Ring' || name === 'sol ring'
                ? { name: 'Sol Ring', fullName: 'Sol Ring', foundBy: 'index' }
                : { name, fullName: name };
        image = 'https://cards.scryfall.io/sol-ring.jpg';
        routes = channelsHandlers(store, auth, picking(), () => 42);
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
            [
                {
                    channel: 'mtg_tradepost',
                    channelTitle: 'MTG Tradepost',
                    postUrl: 'https://t.me/mtg_tradepost/2',
                    caption: '2x A\n3x B\n300 грн за все',
                    reason: 'mixed-lot',
                    postedAt: 2
                }
            ]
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
        await channelsHandlers(store, auth, picking()).review(
            request_,
            'mtg_tradepost'
        );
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

    describe('picking the card of an unclear post', () => {
        const POST = {
            post: 'https://t.me/mtg_tradepost/2',
            caption: '2x A\n3x B\n300 грн за все',
            card: 'sol ring',
            quantity: 2,
            priceUah: 150,
            foil: true
        };
        const pick = (user: User | null, body: unknown) =>
            routes.pick(request('/api/admin/channel-picks', user, { body }));
        const unpick = (user: User | null, body: unknown) =>
            routes.unpick(
                request('/api/admin/channel-picks', user, {
                    method: 'DELETE',
                    body
                })
            );

        test('needs a moderator', async () => {
            expect((await pick(alice, POST)).status).toBe(403);
            expect((await pick(null, POST)).status).toBe(401);
            expect((await unpick(alice, POST)).status).toBe(403);
            expect(store.channels()[0]!.unclear[0]!.pick).toBeNull();
        });

        test('saves the card as Scryfall names it, with its image, and logs who picked', async () => {
            expect((await pick(mod, POST)).status).toBe(204);
            expect(store.channels()[0]!.unclear[0]!.pick).toEqual({
                card: 'Sol Ring',
                quantity: 2,
                priceUah: 150,
                foil: true
            });
            store.review('mtg_tradepost', 'approved');
            expect(
                store.offers('Sol Ring').find((o) => o.priceUah === 150)
            ).toMatchObject({
                image: 'https://cards.scryfall.io/sol-ring.jpg',
                priceUah: 150
            });
            expect(
                logs.find((l) => l.message === 'channel post picked')
            ).toMatchObject({
                post: POST.post,
                card: 'Sol Ring',
                moderator: mod.id
            });
        });

        test('a name typed in another case is saved, and its image asked for, as Scryfall writes it', async () => {
            resolved = (name) => ({
                name,
                fullName: 'Sol Ring',
                foundBy: 'index'
            });
            expect((await pick(mod, POST)).status).toBe(204);
            expect(store.channels()[0]!.unclear[0]!.pick).toMatchObject({
                card: 'Sol Ring'
            });
            expect(priced).toEqual(['Sol Ring']);
        });

        test('a card with no image, or an image lookup that failed, is still saved', async () => {
            image = null;
            expect((await pick(mod, POST)).status).toBe(204);
            image = new Error('Scryfall down');
            expect((await pick(mod, POST)).status).toBe(204);
            expect(
                logs.find((l) => l.message === 'picked card has no image')
            ).toBeDefined();
            expect(store.channels()[0]!.unclear[0]!.pick).not.toBeNull();
        });

        test('a name nothing places is refused as unknown, and one Scryfall couldn’t be asked about as unavailable', async () => {
            const unknown = await pick(mod, {
                ...POST,
                card: 'Nonexistent Card'
            });
            expect([unknown.status, await unknown.json()]).toEqual([
                422,
                { error: 'unknown-card' }
            ]);
            resolved = (name) => ({ name, fullName: name, unavailable: true });
            const unavailable = await pick(mod, POST);
            expect([unavailable.status, await unavailable.json()]).toEqual([
                503,
                { error: 'unavailable' }
            ]);
            expect(store.channels()[0]!.unclear[0]!.pick).toBeNull();
        });

        test('a post that isn’t unclear is refused', async () => {
            const res = await pick(mod, {
                ...POST,
                caption: 'another caption'
            });
            expect([res.status, await res.json()]).toEqual([
                404,
                { error: 'no-post' }
            ]);
        });

        test.each<[string, unknown]>([
            ['no body', undefined],
            [
                'a post that isn’t a public channel’s',
                { ...POST, post: 'https://t.me/c/1/2' }
            ],
            ['no caption', { ...POST, caption: undefined }],
            ['a caption too long', { ...POST, caption: 'x'.repeat(1001) }],
            ['a blank card', { ...POST, card: '  ' }],
            ['a card name too long', { ...POST, card: 'x'.repeat(129) }],
            ['no quantity', { ...POST, quantity: 0 }],
            ['too many copies', { ...POST, quantity: 1000 }],
            ['a fractional price', { ...POST, priceUah: 1.5 }],
            ['no price', { ...POST, priceUah: undefined }],
            ['an absurd price', { ...POST, priceUah: 1_000_001 }],
            ['foil as text', { ...POST, foil: 'yes' }]
        ])('%s is refused', async (_, body) => {
            const res = await pick(mod, body);
            expect([res.status, await res.json()]).toEqual([
                400,
                { error: 'invalid' }
            ]);
        });

        test('a pick is taken back; one that isn’t there is not found', async () => {
            await pick(mod, POST);
            expect((await unpick(mod, POST)).status).toBe(204);
            expect(store.channels()[0]!.unclear[0]!.pick).toBeNull();
            expect(
                logs.find((l) => l.message === 'channel pick removed')
            ).toMatchObject({
                post: POST.post,
                moderator: mod.id
            });
            expect((await unpick(mod, POST)).status).toBe(404);
            expect((await unpick(mod, { post: 1 })).status).toBe(404);
        });

        test('without an image lookup configured, the card has none', async () => {
            const bare = channelsHandlers(
                store,
                auth,
                { names: picking().names },
                () => 42
            );
            expect(
                (
                    await bare.pick(
                        request('/api/admin/channel-picks', mod, { body: POST })
                    )
                ).status
            ).toBe(204);
        });
    });
});
