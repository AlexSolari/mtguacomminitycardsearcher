import { beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '@/server/db/database';
import {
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
            note: 'Fresh',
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
            postedAt: 1_797_000_000_000 + UNCLEAR_SHOWN + 5
        });
    });
});
