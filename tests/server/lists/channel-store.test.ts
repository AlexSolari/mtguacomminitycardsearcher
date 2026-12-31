import { beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '@/server/db/database';
import {
    CARDS_SHOWN,
    ChannelStore,
    UNCLEAR_SHOWN,
    type ChannelOfferEntry,
    type ChannelUnclearEntry
} from '@/server/lists/channel-store';

const offer = (
    card: string,
    priceUah: number,
    extra: Partial<ChannelOfferEntry> = {}
): ChannelOfferEntry => ({
    channel: 'mtg_tradepost',
    channelTitle: 'MTG Tradepost',
    postUrl: `https://t.me/mtg_tradepost/${priceUah}`,
    name: card,
    card,
    fullName: card,
    quantity: 1,
    priceUah,
    foil: false,
    language: null,
    note: null,
    image: null,
    postedAt: 1_797_000_000_000,
    editedAt: null,
    ...extra
});
const unclear = (
    id: number,
    extra: Partial<ChannelUnclearEntry> = {}
): ChannelUnclearEntry => ({
    channel: 'mtg_tradepost',
    channelTitle: 'MTG Tradepost',
    postUrl: `https://t.me/mtg_tradepost/${id}`,
    caption: `caption ${id}`,
    reason: 'mixed-lot',
    postedAt: 1_797_000_000_000 + id,
    ...extra
});

describe('ChannelStore', () => {
    let store: ChannelStore;
    beforeEach(() => {
        store = new ChannelStore(openDatabase(':memory:'));
    });

    test('a channel seen for the first time waits for a moderator, and its offers stay out of search', () => {
        expect(store.replaceAll([offer('Sol Ring', 20)], [], 5)).toEqual({
            newChannels: ['mtg_tradepost']
        });
        expect(store.offers('Sol Ring')).toEqual([]);
        expect(store.channels()).toMatchObject([
            {
                username: 'mtg_tradepost',
                title: 'MTG Tradepost',
                status: 'pending',
                firstSeenAt: 5,
                reviewedAt: null,
                offers: 1
            }
        ]);
    });

    test('an approved channel is searched by name or full name, the cheapest first', () => {
        store.replaceAll(
            [
                offer('Sol Ring', 30, {
                    foil: true,
                    language: 'ja',
                    note: 'Fresh'
                }),
                offer('Sol Ring', 20),
                offer('Fire', 10, { fullName: 'Fire // Ice' })
            ],
            []
        );
        expect(store.review('mtg_tradepost', 'approved', 9)).toBe(true);
        expect(store.offers('sol ring').map((o) => o.priceUah)).toEqual([
            20, 30
        ]);
        expect(store.offers('Sol Ring')[1]).toMatchObject({
            foil: true,
            language: 'ja',
            channel: 'mtg_tradepost',
            channelTitle: 'MTG Tradepost'
        });
        // a double-faced card is found by either name
        expect(store.offers('Ice', 'Fire // Ice').map((o) => o.card)).toEqual([
            'Fire'
        ]);
        expect(store.offers('Fire').map((o) => o.card)).toEqual(['Fire']);
        expect(store.offers('Mana Vault')).toEqual([]);
    });

    test('a load replaces the channel’s offers: a sold card disappears, one the feed no longer mentions too', () => {
        store.replaceAll(
            [offer('Sol Ring', 20), offer('Mana Vault', 50)],
            [unclear(1)]
        );
        store.review('mtg_tradepost', 'approved');
        expect(
            store.replaceAll([offer('Mana Vault', 50)], [], 9).newChannels
        ).toEqual([]);
        expect(store.offers('Sol Ring')).toEqual([]);
        expect(store.offers('Mana Vault')).toHaveLength(1);
        expect(store.channels()[0]).toMatchObject({
            status: 'approved',
            offers: 1,
            unclearCount: 0
        });
        // nothing offered at all
        store.replaceAll([], []);
        expect(store.offers('Mana Vault')).toEqual([]);
        expect(store.channels()).toMatchObject([
            { username: 'mtg_tradepost', status: 'approved', offers: 0 }
        ]);
    });

    test('an unclear post’s title doesn’t replace the one the channel’s offers carry', () => {
        store.replaceAll(
            [offer('Sol Ring', 20)],
            [unclear(1, { channelTitle: null })]
        );
        expect(store.channels()[0]!.title).toBe('MTG Tradepost');
        // a load with only untitled unclear posts keeps it; a new channel of them is named by its username
        store.replaceAll([], [unclear(1, { channelTitle: null })]);
        expect(store.channels()[0]!.title).toBe('MTG Tradepost');
        store.replaceAll(
            [],
            [unclear(1, { channel: 'bare_channel', channelTitle: null })]
        );
        expect(
            store
                .channels()
                .map((c) => c.title)
                .sort()
        ).toEqual(['MTG Tradepost', 'bare_channel']);
    });

    test('rejecting a channel removes what it offers, and later loads keep nothing of it', () => {
        store.replaceAll([offer('Sol Ring', 20)], [unclear(1)]);
        expect(store.review('mtg_tradepost', 'rejected', 7)).toBe(true);
        expect(store.channels()[0]).toMatchObject({
            status: 'rejected',
            reviewedAt: 7,
            offers: 0,
            unclearCount: 0
        });
        store.replaceAll([offer('Sol Ring', 20)], [unclear(2)]);
        expect(store.channels()[0]).toMatchObject({
            offers: 0,
            unclearCount: 0
        });
        expect(store.review('nobody', 'approved')).toBe(false);
    });

    test('moderators see pending channels first, and each one’s newest unclear posts', () => {
        store.replaceAll(
            [offer('Sol Ring', 20)],
            Array.from({ length: UNCLEAR_SHOWN + 5 }, (_, i) => unclear(i + 1))
        );
        store.replaceAll(
            [
                offer('Opt', 5, {
                    channel: 'second_channel',
                    channelTitle: 'Second'
                })
            ],
            [],
            50
        );
        store.review('mtg_tradepost', 'approved');
        const channels = store.channels();
        expect(channels.map((c) => [c.username, c.status])).toEqual([
            ['second_channel', 'pending'],
            ['mtg_tradepost', 'approved']
        ]);
    });

    test('a first channel’s unclear posts: the newest few, with the count', () => {
        store.replaceAll(
            [],
            Array.from({ length: UNCLEAR_SHOWN + 5 }, (_, i) => unclear(i + 1))
        );
        const [channel] = store.channels();
        expect(channel!.unclearCount).toBe(UNCLEAR_SHOWN + 5);
        expect(channel!.unclear).toHaveLength(UNCLEAR_SHOWN);
        expect(channel!.unclear[0]).toEqual({
            post: `https://t.me/mtg_tradepost/${UNCLEAR_SHOWN + 5}`,
            caption: `caption ${UNCLEAR_SHOWN + 5}`,
            reason: 'mixed-lot',
            postedAt: 1_797_000_000_000 + UNCLEAR_SHOWN + 5,
            suggestion: null,
            pick: null
        });
    });

    describe('a moderator’s pick for an unclear post', () => {
        const PICK = {
            post: 'https://t.me/mtg_tradepost/1',
            caption: 'caption 1',
            card: 'Sol Ring',
            fullName: 'Sol Ring',
            image: 'https://cards.scryfall.io/sol-ring.jpg',
            quantity: 2,
            priceUah: 150,
            foil: true
        };
        const approved = (...entries: ChannelUnclearEntry[]) => {
            store.replaceAll([offer('Mana Vault', 50)], entries, 5);
            store.review('mtg_tradepost', 'approved');
        };

        test('is offered in search as the card, from the channel, at the picked price', () => {
            approved(unclear(1));
            expect(store.pick(PICK, 7, 99)).toBe(true);
            expect(store.offers('sol ring')).toEqual([
                {
                    channel: 'mtg_tradepost',
                    channelTitle: 'MTG Tradepost',
                    postUrl: 'https://t.me/mtg_tradepost/1',
                    card: 'Sol Ring',
                    image: 'https://cards.scryfall.io/sol-ring.jpg',
                    quantity: 2,
                    priceUah: 150,
                    foil: true,
                    language: null,
                    postedAt: 1_797_000_000_001,
                    editedAt: null
                }
            ]);
        });

        test('a double-faced card is found by either name; a pending channel’s pick stays out of search', () => {
            store.replaceAll([], [unclear(1)]);
            store.pick({ ...PICK, card: 'Fire', fullName: 'Fire // Ice' }, 7);
            expect(store.offers('Fire')).toEqual([]);
            store.review('mtg_tradepost', 'approved');
            expect(store.offers('Ice', 'Fire // Ice')).toHaveLength(1);
            expect(store.offers('Fire')).toHaveLength(1);
        });

        test('shows in the admin lists: the unclear post says what was picked and counts as handled, the card is loaded', () => {
            approved(unclear(1), unclear(2));
            store.pick(PICK, 7);
            const [channel] = store.channels();
            expect(channel).toMatchObject({ offers: 2, unclearCount: 1 });
            // picked posts go after the ones still to do
            expect(
                channel!.unclear.map((u) => [u.caption, u.pick?.card])
            ).toEqual([
                ['caption 2', undefined],
                ['caption 1', 'Sol Ring']
            ]);
            expect(channel!.unclear[1]!.pick).toEqual({
                card: 'Sol Ring',
                quantity: 2,
                priceUah: 150,
                foil: true
            });
            expect(
                channel!.cards.map((c) => [
                    c.card,
                    c.manual,
                    c.quantity,
                    c.priceUah,
                    c.foil
                ])
            ).toEqual([
                ['Sol Ring', true, 2, 150, true],
                ['Mana Vault', false, 1, 50, false]
            ]);
        });

        test('survives the feed’s reloads while the post stays unclear, and a new pick replaces it', () => {
            approved(unclear(1));
            store.pick(PICK, 7);
            for (let i = 0; i < 3; i++)
                store.replaceAll([offer('Mana Vault', 50)], [unclear(1)]);
            expect(store.offers('Sol Ring')).toHaveLength(1);
            store.pick(
                { ...PICK, card: 'Opt', fullName: 'Opt', priceUah: 5 },
                8
            );
            expect(store.offers('Sol Ring')).toEqual([]);
            expect(store.offers('Opt')).toMatchObject([{ priceUah: 5 }]);
        });

        test('goes when the post does: deleted by its owner, or edited so it reads differently', () => {
            approved(unclear(1));
            store.pick(PICK, 7);
            // the caption changed: that unclear part is another one now
            store.replaceAll(
                [],
                [unclear(1, { caption: 'caption 1, edited' })]
            );
            expect(store.offers('Sol Ring')).toEqual([]);
            // and back: not remembered
            store.replaceAll([], [unclear(1)]);
            expect(store.channels()[0]!.unclear[0]!.pick).toBeNull();

            store.pick(PICK, 7);
            store.replaceAll([], []); // sold: the post is gone
            expect(store.offers('Sol Ring')).toEqual([]);
            expect(store.channels()[0]!.cards).toEqual([]);
        });

        describe('for a post that named the card and its price', () => {
            const said = { quantity: 4, priceUah: 15, foil: false };
            const post = (suggestion = said) =>
                unclear(1, { reason: 'name-not-found', suggestion });

            test.each([
                ['price', { ...said, priceUah: 20 }],
                ['quantity', { ...said, quantity: 3 }],
                ['finish', { ...said, foil: true }]
            ])('goes when the post’s %s changes', (_, now) => {
                approved(post());
                store.pick(PICK, 7);
                store.replaceAll([], [post(now)]);
                expect(store.offers('Sol Ring')).toEqual([]);
                // the moderator's form starts from what the post says now
                expect(store.channels()[0]!.unclear[0]).toMatchObject({
                    pick: null,
                    suggestion: now
                });
            });

            test('stays at the moderator’s own price while the post says the same', () => {
                approved(post());
                store.pick({ ...PICK, priceUah: 12 }, 7);
                for (let i = 0; i < 2; i++) store.replaceAll([], [post()]);
                expect(store.offers('Sol Ring')).toMatchObject([
                    { priceUah: 12 }
                ]);
            });

            test('named twice in the post, a change to either drops it; their order doesn’t matter', () => {
                const foil = post({ ...said, priceUah: 50, foil: true });
                approved(post(), foil);
                store.pick(PICK, 7);
                store.replaceAll([], [foil, post()]);
                expect(store.offers('Sol Ring')).toHaveLength(1);
                store.replaceAll([], [post()]);
                expect(store.offers('Sol Ring')).toEqual([]);
            });
        });

        test('is taken back, and the post is unclear again', () => {
            approved(unclear(1));
            store.pick(PICK, 7);
            expect(store.unpick(PICK.post, PICK.caption)).toBe(true);
            expect(store.offers('Sol Ring')).toEqual([]);
            expect(store.channels()[0]).toMatchObject({ unclearCount: 1 });
            expect(store.unpick(PICK.post, PICK.caption)).toBe(false);
        });

        test('only an unclear post can be picked for', () => {
            approved(unclear(1));
            expect(
                store.pick({ ...PICK, post: 'https://t.me/mtg_tradepost/9' }, 7)
            ).toBe(false);
            expect(store.pick({ ...PICK, caption: 'another' }, 7)).toBe(false);
            expect(store.offers('Sol Ring')).toEqual([]);
        });

        test('rejecting the channel drops its picks', () => {
            approved(unclear(1));
            store.pick(PICK, 7);
            store.review('mtg_tradepost', 'rejected');
            store.review('mtg_tradepost', 'approved');
            expect(store.offers('Sol Ring')).toEqual([]);
            // and a rejected channel's later loads keep none either
            store.review('mtg_tradepost', 'rejected');
            store.replaceAll([], [unclear(1)]);
            expect(store.channels()[0]).toMatchObject({
                offers: 0,
                unclear: []
            });
        });

        test('what a post said of its price is offered with it', () => {
            approved(
                unclear(1, {
                    reason: 'name-not-found',
                    suggestion: { quantity: 4, priceUah: 15, foil: true }
                }),
                unclear(2)
            );
            const posts = store.channels()[0]!.unclear;
            expect(
                posts.find((u) => u.caption === 'caption 1')!.suggestion
            ).toEqual({
                quantity: 4,
                priceUah: 15,
                foil: true
            });
            expect(
                posts.find((u) => u.caption === 'caption 2')!.suggestion
            ).toBeNull();
        });

        test('the cards shown are the newest few', () => {
            store.replaceAll(
                Array.from({ length: CARDS_SHOWN + 5 }, (_, i) =>
                    offer('Sol Ring', i + 1, {
                        postedAt: 1_797_000_000_000 + i
                    })
                ),
                []
            );
            const [channel] = store.channels();
            expect(channel!.offers).toBe(CARDS_SHOWN + 5);
            expect(channel!.cards).toHaveLength(CARDS_SHOWN);
            expect(channel!.cards[0]!.priceUah).toBe(CARDS_SHOWN + 5);
        });
    });
});
