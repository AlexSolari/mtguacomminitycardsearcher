import { beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '@/server/db/database';
import {
    ChatFeedIngest,
    MAX_CHANNEL_OFFERS,
    channelOfferEntry,
    channelUnclearEntry,
    type ChannelFeed
} from '@/server/lists/chat-feed-ingest';
import { ChannelStore } from '@/server/lists/channel-store';
import { ListStore } from '@/server/lists/list-store';
import { WIPE_GUARD_MIN } from '@/server/lists/wipe-guard';
import {
    ScryfallNameResolver,
    type ResolvedName
} from '@/server/scryfall/name-resolver';
import { HttpError } from '@/server/outbound/shop-client';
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
const LIST = {
    telegramId: 500,
    username: 'poster_1',
    displayName: 'Poster',
    link: 'https://www.mtggoldfish.com/deck/6906342#paper',
    postUrl: 'https://t.me/mtgtradeukraine/10',
    chatTitle: 'Торговий майданчик MTG',
    postedAt: Date.now() - 3_600_000 // recent, or its list would be too old to add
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

describe('ChatFeedIngest with channels', () => {
    let db: ReturnType<typeof openDatabase>;
    let channels: ChannelStore;
    let feed: () => Record<string, unknown>;
    let resolved: (name: string) => ResolvedName;
    let asked: string[][];
    let newChannels: string[][];
    let ingest: ChatFeedIngest;
    let at: number;

    const names = () => ({
        resolve: async (name: string) => resolved(name),
        resolveAll: (list: string[]) => {
            asked.push(list);
            return list.map(async (name) => resolved(name));
        }
    });
    const ingestWith = (
        extra: object = {},
        namesOf: ChannelFeed['names'] = names()
    ) =>
        new ChatFeedIngest(new ListStore(db), () => {}, {
            store: channels,
            names: namesOf,
            ...extra
        });
    // pushes a snapshot, each newer than the last, and waits for its channels to be applied
    const push = async (body = feed(), to = ingest) => {
        const outcome = to.accept({ generatedAt: ++at, ...body });
        await to.idle();
        return outcome;
    };
    const offers = (n: number, channel = 'mtg_tradepost') =>
        Array.from({ length: n }, (_, i) => ({
            ...OFFER,
            channel,
            postUrl: `https://t.me/${channel}/${3000 + i}`
        }));
    const offerCount = () =>
        db
            .query<{ n: number }, []>(
                'SELECT count(*) AS n FROM channel_offers'
            )
            .get()!.n;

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
        at = 1_797_000_000_000;
        ingest = ingestWith({
            onNewChannels: (c: string[]) => newChannels.push(c)
        });
        logs.length = 0;
    });

    const logged = (message: string) => logs.find((l) => l.message === message);

    test('stores the offers and unclear posts, and says which channel is new', async () => {
        expect(await push()).toMatchObject({
            result: 'accepted',
            channels: true
        });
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
        // pushed again: not new any more
        await push();
        expect(newChannels).toHaveLength(1);
    });

    test('a name written in another case is stored as Scryfall writes it', async () => {
        resolved = (name) => ({
            name,
            fullName: 'Stormwing Entity',
            foundBy: 'index'
        });
        await push({
            ...feed(),
            offers: [{ ...OFFER, name: 'STORMWING ENTITY' }]
        });
        expect(channels.channels()[0]!.cards).toMatchObject([
            { card: 'Stormwing Entity' }
        ]);
    });

    test('the answer comes before the names are placed', async () => {
        let release = () => {};
        const gate = new Promise<void>((r) => (release = r));
        const slow = ingestWith(
            {},
            {
                resolve: async (name) => resolved(name),
                resolveAll: (list) =>
                    list.map(async (name) => (await gate, resolved(name)))
            }
        );
        slow.accept({ generatedAt: ++at, ...feed() });
        expect(channels.channels()).toEqual([]);
        release();
        await slow.idle();
        expect(channels.channels()).toHaveLength(1);
    });

    test('snapshots that arrive while one is being placed: only the newest is applied after it', async () => {
        let release = () => {};
        const gate = new Promise<void>((r) => (release = r));
        const seen: string[][] = [];
        const slow = ingestWith(
            {},
            {
                resolve: async (name) => resolved(name),
                resolveAll: (list) => {
                    seen.push(list);
                    return list.map(
                        async (name) => (await gate, resolved(name))
                    );
                }
            }
        );
        const body = (name: string) => ({
            lists: [],
            offers: [{ ...OFFER, name }],
            unclear: []
        });
        slow.accept({ generatedAt: ++at, ...body('Stormwing Entity') });
        slow.accept({ generatedAt: ++at, ...body('Sol Ring') });
        slow.accept({ generatedAt: ++at, ...body('Mana Crypt') });
        release();
        await slow.idle();
        expect(seen).toEqual([['Stormwing Entity'], ['Mana Crypt']]);
    });

    test('an offer’s card nothing could place becomes an unclear post, name-not-found', async () => {
        feed = () => ({
            lists: [],
            offers: [{ ...OFFER, name: 'Мистик' }],
            unclear: []
        });
        await push();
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

    test('a moderator’s pick for an unclear post survives every push while the post stays unclear', async () => {
        feed = () => ({
            lists: [],
            offers: [{ ...OFFER, name: 'Мистик' }],
            unclear: [UNCLEAR]
        });
        await push();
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
        await push();
        await push();
        expect(channels.offers('Sol Ring')).toHaveLength(1);
        // the owner sold it and deleted the post: the pick goes with it
        feed = () => ({ lists: [], offers: [], unclear: [] });
        await push();
        expect(channels.offers('Sol Ring')).toEqual([]);
    });

    test('invalid entries are counted and left out', async () => {
        feed = () => ({
            lists: [],
            offers: [OFFER, { ...OFFER, priceUah: 0 }],
            unclear: [UNCLEAR, null]
        });
        await push();
        expect(logged('channel offers loaded')).toMatchObject({
            offers: 1,
            invalid: 2
        });
    });

    test('an approved channel’s sold cards leave with the next push', async () => {
        await push();
        channels.review('mtg_tradepost', 'approved');
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
        feed = () => ({ lists: [], offers: [], unclear: [] });
        await push();
        expect(channels.offers('Stormwing Entity')).toEqual([]);
    });

    test('a snapshot without offers (an older bot) replaces nothing', async () => {
        await push();
        channels.review('mtg_tradepost', 'approved');
        expect(await push({ lists: [] })).toMatchObject({ channels: false });
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
        await push({ lists: [], offers: 'x', unclear: [] });
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
    });

    test('names Scryfall couldn’t be asked about replace nothing, and the next push tries again', async () => {
        await push();
        channels.review('mtg_tradepost', 'approved');
        resolved = (name) => ({ name, fullName: name, unavailable: true });
        // nothing to resolve: an empty snapshot still replaces
        feed = () => ({ lists: [], offers: [], unclear: [] });
        await push();
        expect(channels.offers('Stormwing Entity')).toEqual([]);

        feed = () => ({ lists: [], offers: [OFFER], unclear: [] });
        await push();
        expect(channels.offers('Stormwing Entity')).toEqual([]);
        expect(
            logged('channel offers not loaded, card names unavailable')
        ).toMatchObject({ offers: 1 });
        resolved = (name) => ({ name, fullName: name, foundBy: 'index' });
        await push();
        expect(channels.offers('Stormwing Entity')).toHaveLength(1);
    });

    test('many names nothing places don’t hold up the rest, however short Scryfall’s queue', async () => {
        const queue = 11; // what fits in 5 s at 500 ms apart (scryfallClient)
        let waiting = 0;
        const client = fakeApiClient('https://api.scryfall.com', {
            fetchJson: async (_url, init) => {
                if (init.method === 'POST')
                    return { data: [{ name: 'Stormwing Entity' }] };
                if (waiting >= queue) throw new Error('server busy');
                waiting++;
                await Bun.sleep(0);
                waiting--;
                throw new HttpError(404);
            }
        });
        const unknown = offers(40).map((o, i) => ({
            ...o,
            name: `Невідома ${i}`
        }));
        await push(
            { lists: [], offers: [OFFER, ...unknown], unclear: [] },
            ingestWith({}, new ScryfallNameResolver(client, undefined, client))
        );
        expect(offerCount()).toBe(1);
        expect(channels.channels()[0]).toMatchObject({ unclearCount: 40 });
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
        await push();
        expect(asked[0]).toHaveLength(MAX_CHANNEL_OFFERS);
    });

    test('a failure of the name lookup is a warning, and the snapshot’s lists are in anyway', async () => {
        const failing = ingestWith(
            {},
            {
                resolve: async () => {
                    throw new Error('boom');
                },
                resolveAll: (list) =>
                    list.map(async () => {
                        throw new Error('boom');
                    })
            }
        );
        const body = { ...feed(), lists: [LIST] };
        expect(await push(body, failing)).toMatchObject({
            counts: { added: 1 }
        });
        expect(logged('channel offers failed')).toBeDefined();
    });

    describe('wipe guard', () => {
        const stock = async (n: number) => {
            feed = () => ({ lists: [], offers: offers(n), unclear: [] });
            await push();
            channels.review('mtg_tradepost', 'approved');
            expect(offerCount()).toBe(n);
            logs.length = 0;
        };

        test('an empty snapshot over a stocked channel is refused, with its lists left out too', async () => {
            await stock(WIPE_GUARD_MIN);
            const outcome = await push({
                lists: [LIST],
                offers: [],
                unclear: []
            });
            expect(outcome).toEqual({
                result: 'refused',
                lost: 'offers',
                channel: 'mtg_tradepost',
                stored: WIPE_GUARD_MIN,
                incoming: 0
            });
            expect(offerCount()).toBe(WIPE_GUARD_MIN);
            expect(new ListStore(db).withStatus('pending')).toEqual([]);
            expect(
                logged('chat feed snapshot refused as a wipe')
            ).toMatchObject({
                level: 'error',
                lost: 'offers',
                channel: 'mtg_tradepost'
            });
        });

        test('one channel emptied behind a bigger one is refused, and forcing it goes through', async () => {
            const both = [...offers(10), ...offers(40, 'big_channel')];
            await push({ lists: [], offers: both, unclear: [] });
            const broken = {
                lists: [],
                offers: offers(40, 'big_channel'),
                unclear: []
            };
            expect(await push(broken)).toMatchObject({
                result: 'refused',
                channel: 'mtg_tradepost',
                stored: 10,
                incoming: 0
            });
            expect(offerCount()).toBe(50);
            expect((await push({ ...broken, force: true })).result).toBe(
                'accepted'
            );
            expect(offerCount()).toBe(40);
        });

        test('a rejected channel’s offers don’t stand in for another’s lost ones', async () => {
            await push({
                lists: [],
                offers: [...offers(10), ...offers(40, 'spam_channel')],
                unclear: []
            });
            channels.review('spam_channel', 'rejected');
            expect(
                await push({
                    lists: [],
                    offers: offers(40, 'spam_channel'),
                    unclear: []
                })
            ).toMatchObject({ result: 'refused', channel: 'mtg_tradepost' });
            expect(offerCount()).toBe(10);
        });

        test('losing moderators’ picks is refused unless forced', async () => {
            const posts = [1, 2, 3].map((i) => ({
                ...UNCLEAR,
                postUrl: `https://t.me/mtg_tradepost/${i}`
            }));
            await push({ lists: [], offers: [], unclear: posts });
            channels.review('mtg_tradepost', 'approved');
            for (const { postUrl, caption } of posts)
                channels.pick(
                    {
                        post: postUrl,
                        caption,
                        card: 'Sol Ring',
                        fullName: 'Sol Ring',
                        image: null,
                        quantity: 1,
                        priceUah: 100,
                        foil: false
                    },
                    1
                );
            const broken = { lists: [], offers: [], unclear: [] };
            expect(await push(broken)).toMatchObject({
                result: 'refused',
                lost: 'picks',
                stored: 3,
                incoming: 0
            });
            expect(channels.offers('Sol Ring')).toHaveLength(3);
            await push({ ...broken, force: true });
            expect(channels.offers('Sol Ring')).toEqual([]);
        });

        test('losing more than half is refused; half or fewer lost passes', async () => {
            await stock(10);
            expect(
                (await push({ lists: [], offers: offers(4), unclear: [] }))
                    .result
            ).toBe('refused');
            expect(
                (await push({ lists: [], offers: offers(5), unclear: [] }))
                    .result
            ).toBe('accepted');
            expect(offerCount()).toBe(5);
        });

        test('a refused snapshot isn’t counted: the same date can be pushed again, forced', async () => {
            await stock(WIPE_GUARD_MIN);
            const wipe = { lists: [], offers: [], unclear: [] };
            at++;
            expect(ingest.accept({ generatedAt: at, ...wipe }).result).toBe(
                'refused'
            );
            expect(
                ingest.accept({ generatedAt: at, ...wipe, force: true }).result
            ).toBe('accepted');
            await ingest.idle();
            expect(offerCount()).toBe(0);
        });

        test('below WIPE_GUARD_MIN a channel may sell out freely', async () => {
            await stock(WIPE_GUARD_MIN - 1);
            expect(
                (await push({ lists: [], offers: [], unclear: [] })).result
            ).toBe('accepted');
            expect(offerCount()).toBe(0);
        });

        test('a snapshot without offers is not a wipe', async () => {
            await stock(WIPE_GUARD_MIN);
            expect((await push({ lists: [] })).result).toBe('accepted');
            expect(offerCount()).toBe(WIPE_GUARD_MIN);
        });
    });

    describe('images', () => {
        const loaderWith = (images: {
            price: (
                cards: { name: string }[]
            ) => Promise<{ name: string; image?: string }[]>;
        }) => ingestWith({ images: images as never });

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
            await push(
                feed(),
                loaderWith({
                    price: async (cards) => {
                        asked.push(cards.map((c) => c.name));
                        return cards.map((c) => ({
                            ...c,
                            image: `https://cards.scryfall.io/${c.name}.jpg`
                        }));
                    }
                })
            );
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
            await push(feed(), loaderWith({ price: async (cards) => cards }));
            channels.review('mtg_tradepost', 'approved');
            expect(channels.offers('Stormwing Entity')[0]!.image).toBeNull();

            await push(
                feed(),
                loaderWith({
                    price: async () => {
                        throw new Error('unavailable');
                    }
                })
            );
            expect(channels.offers('Stormwing Entity')).toHaveLength(1);
            expect(
                logged('channel offers loaded without images')
            ).toBeDefined();
        });

        test('nothing to look up, no request', async () => {
            feed = () => ({ lists: [], offers: [], unclear: [UNCLEAR] });
            let calls = 0;
            await push(
                feed(),
                loaderWith({ price: async (cards) => (calls++, cards) })
            );
            expect(calls).toBe(0);
        });
    });

    test('without channels configured the snapshot’s offers are ignored', async () => {
        const plain = new ChatFeedIngest(new ListStore(db), () => {});
        expect(await push(feed(), plain)).toMatchObject({ channels: false });
        expect(channels.channels()).toEqual([]);
    });
});
