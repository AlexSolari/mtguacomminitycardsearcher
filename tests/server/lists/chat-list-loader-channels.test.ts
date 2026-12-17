import { beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '@/server/db/database';
import {
    CHAT_LISTS_URL,
    ChatListLoader,
    MAX_CHANNEL_OFFERS,
    channelOfferEntry,
    channelUnclearEntry
} from '@/server/lists/chat-list-loader';
import { ChannelStore } from '@/server/lists/channel-store';
import { ListStore } from '@/server/lists/list-store';
import type { ResolvedName } from '@/server/scryfall/name-resolver';
import { captureLogs } from '../capture-logs';
import { fakeApiClient } from '../fake-client';

const logs = captureLogs();

const OFFER = {
    name: ' Stormwing Entity ',
    quantity: 4,
    priceUah: 15,
    foil: false,
    language: null,
    note: null,
    postUrl: 'https://t.me/mtg_tradepost/3423',
    channel: 'MTG_Tradepost',
    channelTitle: 'MTG Tradepost',
    postedAt: 1_797_000_000_000,
    editedAt: null
};
const UNCLEAR = {
    postUrl: 'https://t.me/mtg_tradepost/3418',
    channel: 'mtg_tradepost',
    channelTitle: 'MTG Tradepost',
    caption: '2x A\n3x B\n300 грн за все',
    reason: 'mixed-lot',
    postedAt: 1_797_000_001_000
};

describe('channelOfferEntry', () => {
    test('a well-formed offer, with its name trimmed and its channel taken from the post', () => {
        expect(channelOfferEntry(OFFER)).toEqual({
            ...OFFER,
            name: 'Stormwing Entity',
            channel: 'mtg_tradepost'
        });
        expect(
            channelOfferEntry({
                ...OFFER,
                foil: true,
                language: 'ja',
                note: ' Fresh unban ',
                editedAt: 1_797_000_002_000
            })
        ).toMatchObject({
            foil: true,
            language: 'ja',
            note: 'Fresh unban',
            editedAt: 1_797_000_002_000
        });
    });

    test.each<[string, unknown]>([
        ['not an object', 'text'],
        ['null', null],
        [
            'a private channel’s post',
            { ...OFFER, postUrl: 'https://t.me/c/1/2' }
        ],
        [
            'a post on another site',
            { ...OFFER, postUrl: 'https://example.com/a/1' }
        ],
        [
            'a channel that isn’t the post’s',
            { ...OFFER, channel: 'other_channel' }
        ],
        ['no name', { ...OFFER, name: ' ' }],
        ['a name too long', { ...OFFER, name: 'x'.repeat(129) }],
        ['no title', { ...OFFER, channelTitle: undefined }],
        ['a zero quantity', { ...OFFER, quantity: 0 }],
        ['a fractional quantity', { ...OFFER, quantity: 1.5 }],
        ['too many copies', { ...OFFER, quantity: 1000 }],
        ['a zero price', { ...OFFER, priceUah: 0 }],
        ['a price as text', { ...OFFER, priceUah: '15' }],
        ['an absurd price', { ...OFFER, priceUah: 1_000_001 }],
        ['no date', { ...OFFER, postedAt: undefined }],
        ['a bad edit date', { ...OFFER, editedAt: 'yesterday' }],
        ['foil as text', { ...OFFER, foil: 'yes' }],
        ['a language that isn’t a code', { ...OFFER, language: 'Japanese' }],
        ['a note too long', { ...OFFER, note: 'x'.repeat(201) }]
    ])('%s is refused', (_, value) => {
        expect(channelOfferEntry(value)).toBeNull();
    });
});

describe('channelUnclearEntry', () => {
    test('a well-formed post; a missing title is null, a long caption is cut', () => {
        expect(channelUnclearEntry(UNCLEAR)).toEqual(UNCLEAR);
        expect(
            channelUnclearEntry({ ...UNCLEAR, channelTitle: undefined })
        ).toMatchObject({ channelTitle: null });
        expect(
            channelUnclearEntry({ ...UNCLEAR, caption: 'x'.repeat(5000) })!
                .caption
        ).toHaveLength(1000);
    });

    test.each<[string, unknown]>([
        ['null', null],
        ['a private post', { ...UNCLEAR, postUrl: 'https://t.me/c/1/2' }],
        ['another channel', { ...UNCLEAR, channel: 'other_channel' }],
        ['no caption', { ...UNCLEAR, caption: 5 }],
        ['a reason with markup', { ...UNCLEAR, reason: '<b>' }],
        ['no date', { ...UNCLEAR, postedAt: 0 }]
    ])('%s is refused', (_, value) => {
        expect(channelUnclearEntry(value)).toBeNull();
    });
});

describe('ChatListLoader with channels', () => {
    let db: ReturnType<typeof openDatabase>;
    let channels: ChannelStore;
    let feed: () => unknown;
    let resolved: (name: string) => ResolvedName;
    let asked: string[][];
    let newChannels: string[][];
    let loader: ChatListLoader;

    beforeEach(() => {
        db = openDatabase(':memory:');
        channels = new ChannelStore(db);
        feed = () => ({ lists: [], offers: [OFFER], unclear: [UNCLEAR] });
        // the name resolver: the cards it knows are placed, the rest are not
        resolved = (name) =>
            name === 'Stormwing Entity'
                ? { name, fullName: name, foundBy: 'index' }
                : { name, fullName: name };
        asked = [];
        newChannels = [];
        const client = fakeApiClient(new URL(CHAT_LISTS_URL).origin, {
            fetchJson: async () => feed()
        });
        const names = {
            resolve: async (name: string) => resolved(name),
            resolveAll: (list: string[]) => {
                asked.push(list);
                return list.map(async (name) => resolved(name));
            }
        };
        loader = new ChatListLoader(
            new ListStore(db),
            'key',
            () => {},
            client,
            {
                store: channels,
                names,
                onNewChannels: (c) => newChannels.push(c)
            }
        );
        logs.length = 0;
    });

    const logged = (message: string) => logs.find((l) => l.message === message);

    test('stores the offers and unclear posts, and says which channel is new', async () => {
        await loader.load();
        expect(asked).toEqual([['Stormwing Entity']]);
        expect(newChannels).toEqual([['mtg_tradepost']]);
        expect(channels.channels()).toMatchObject([
            {
                username: 'mtg_tradepost',
                status: 'pending',
                offers: 1,
                unclearCount: 1
            }
        ]);
        expect(logged('channel offers loaded')).toMatchObject({
            offers: 1,
            unclear: 1,
            invalid: 0,
            newChannels: 1
        });
        // loaded again: not new any more
        await loader.load();
        expect(newChannels).toHaveLength(1);
    });

    test('an offer’s card nothing could place becomes an unclear post, name-not-found', async () => {
        feed = () => ({
            lists: [],
            offers: [{ ...OFFER, name: 'Мистик' }],
            unclear: []
        });
        await loader.load();
        expect(channels.channels()[0]).toMatchObject({
            offers: 0,
            unclear: [
                {
                    post: OFFER.postUrl,
                    caption: 'Мистик',
                    reason: 'name-not-found',
                    // what the post asked, for the moderator who picks its card
                    suggestion: { quantity: 4, priceUah: 15, foil: false },
                    pick: null
                }
            ]
        });
    });

    test('a moderator’s pick for an unclear post survives every load while the post stays unclear', async () => {
        feed = () => ({
            lists: [],
            offers: [{ ...OFFER, name: 'Мистик' }],
            unclear: [UNCLEAR]
        });
        await loader.load();
        channels.review('mtg_tradepost', 'approved');
        channels.pick(
            {
                post: UNCLEAR.postUrl,
                caption: UNCLEAR.caption,
                card: 'Sol Ring',
                fullName: 'Sol Ring',
                image: null,
                quantity: 1,
                priceUah: 100,
                foil: false
            },
            1
        );
        await loader.load();
        await loader.load();
        expect(channels.offers('Sol Ring')).toHaveLength(1);
        // the owner sold it and deleted the post: the pick goes with it
        feed = () => ({ lists: [], offers: [], unclear: [] });
        await loader.load();
        expect(channels.offers('Sol Ring')).toEqual([]);
    });

    test('invalid entries are counted and left out', async () => {
        feed = () => ({
            lists: [],
            offers: [OFFER, { ...OFFER, priceUah: 0 }],
            unclear: [UNCLEAR, null]
        });
        await loader.load();
        expect(logged('channel offers loaded')).toMatchObject({
            offers: 1,
            invalid: 2
        });
    });

    test('an approved channel’s sold cards leave with the next load', async () => {
        await loader.load();
        channels.review('mtg_tradepost', 'approved');
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
        feed = () => ({ lists: [], offers: [], unclear: [] });
        await loader.load();
        expect(channels.offers('Stormwing Entity')).toEqual([]);
    });

    test('a feed without offers (an older bot) replaces nothing', async () => {
        await loader.load();
        channels.review('mtg_tradepost', 'approved');
        feed = () => ({ lists: [] });
        await loader.load();
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
        feed = () => ({ lists: [], offers: 'x', unclear: [] });
        await loader.load();
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
    });

    test('names Scryfall couldn’t be asked about replace nothing, and the next load tries again', async () => {
        await loader.load();
        channels.review('mtg_tradepost', 'approved');
        resolved = (name) => ({ name, fullName: name, unavailable: true });
        feed = () => ({ lists: [], offers: [], unclear: [] });
        // nothing to resolve: an empty feed still replaces
        await loader.load();
        expect(channels.offers('Stormwing Entity')).toEqual([]);

        feed = () => ({ lists: [], offers: [OFFER], unclear: [] });
        await loader.load();
        expect(channels.offers('Stormwing Entity')).toEqual([]);
        expect(
            logged('channel offers not loaded, card names unavailable')
        ).toMatchObject({
            offers: 1
        });
        resolved = (name) => ({ name, fullName: name, foundBy: 'index' });
        await loader.load();
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
    });

    test('only the first MAX_CHANNEL_OFFERS offers are read', async () => {
        feed = () => ({
            lists: [],
            offers: Array.from(
                { length: MAX_CHANNEL_OFFERS + 10 },
                () => OFFER
            ),
            unclear: []
        });
        await loader.load();
        expect(asked[0]).toHaveLength(MAX_CHANNEL_OFFERS);
    });

    test('a failure of the name lookup is a warning, and the load still finishes', async () => {
        const failing = new ChatListLoader(
            new ListStore(db),
            'key',
            () => {},
            fakeApiClient(new URL(CHAT_LISTS_URL).origin, {
                fetchJson: async () => feed()
            }),
            {
                store: channels,
                names: {
                    resolve: async () => {
                        throw new Error('boom');
                    },
                    resolveAll: (list) =>
                        list.map(async () => {
                            throw new Error('boom');
                        })
                }
            }
        );
        await failing.load();
        expect(logged('channel offers failed')).toBeDefined();
    });

    describe('images', () => {
        const loaderWith = (images: {
            price: (
                cards: { name: string }[]
            ) => Promise<{ name: string; image?: string }[]>;
        }) =>
            new ChatListLoader(
                new ListStore(db),
                'key',
                () => {},
                fakeApiClient(new URL(CHAT_LISTS_URL).origin, {
                    fetchJson: async () => feed()
                }),
                {
                    store: channels,
                    names: {
                        resolve: async (name: string) => resolved(name),
                        resolveAll: (list: string[]) =>
                            list.map(async (name) => resolved(name))
                    },
                    images: images as never
                }
            );

        test('each distinct card is asked for once, and its offers get Scryfall’s image', async () => {
            feed = () => ({
                lists: [],
                offers: [
                    OFFER,
                    { ...OFFER, postUrl: 'https://t.me/mtg_tradepost/3424' }
                ],
                unclear: []
            });
            const asked: string[][] = [];
            await loaderWith({
                price: async (cards) => {
                    asked.push(cards.map((c) => c.name));
                    return cards.map((c) => ({
                        ...c,
                        image: `https://cards.scryfall.io/${c.name}.jpg`
                    }));
                }
            }).load();
            expect(asked).toEqual([['Stormwing Entity']]);
            channels.review('mtg_tradepost', 'approved');
            expect(
                channels.offers('Stormwing Entity').map((o) => o.image)
            ).toEqual([
                'https://cards.scryfall.io/Stormwing Entity.jpg',
                'https://cards.scryfall.io/Stormwing Entity.jpg'
            ]);
        });

        test('a card Scryfall has no image for, or no answer, still gets its offer, without one', async () => {
            await loaderWith({ price: async (cards) => cards }).load();
            channels.review('mtg_tradepost', 'approved');
            expect(channels.offers('Stormwing Entity')[0]!.image).toBeNull();

            await loaderWith({
                price: async () => {
                    throw new Error('unavailable');
                }
            }).load();
            expect(channels.offers('Stormwing Entity')).toHaveLength(1);
            expect(
                logged('channel offers loaded without images')
            ).toBeDefined();
        });

        test('nothing to look up, no request', async () => {
            feed = () => ({ lists: [], offers: [], unclear: [UNCLEAR] });
            let calls = 0;
            await loaderWith({
                price: async (cards) => (calls++, cards)
            }).load();
            expect(calls).toBe(0);
        });
    });

    test('without channels configured the feed’s offers are ignored', async () => {
        const plain = new ChatListLoader(
            new ListStore(db),
            'key',
            () => {},
            fakeApiClient(new URL(CHAT_LISTS_URL).origin, {
                fetchJson: async () => feed()
            })
        );
        await plain.load();
        expect(channels.channels()).toEqual([]);
    });
});
