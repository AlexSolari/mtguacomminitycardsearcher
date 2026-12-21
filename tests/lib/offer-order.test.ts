import { describe, expect, test } from 'bun:test';
import {
    mixedOffers,
    offerUah,
    parseOrder,
    usesNbuRate
} from '@/lib/offer-order';
import { splitMatches } from '@/lib/results';
import type { CardResult, Seller } from '@/shared/search-result';

let n = 0;
const seller = (patch: Partial<Seller> = {}): Seller => ({
    name: 'Someone',
    username: 'someone',
    list: 'https://www.moxfield.com/decks/x',
    listTitle: null,
    updatedAt: 0,
    printing: null,
    ...patch
});
const shop = (price: number | null): CardResult => ({
    shop: 'gin',
    name: 'Sol Ring',
    url: `https://example.com/${++n}`,
    image: null,
    price
});
const player = (
    usdPrice: number | undefined,
    usdRate?: number
): CardResult => ({
    shop: 'traders',
    name: 'Sol Ring',
    url: `https://t.me/p${++n}`,
    image: null,
    price: null,
    usdPrice,
    usdRate,
    seller: seller()
});
const channel = (askingUah: number): CardResult => ({
    shop: 'traders',
    name: 'Sol Ring',
    url: `https://t.me/c/${++n}`,
    image: null,
    price: null,
    askingUah,
    seller: seller({ fromChannel: { channel: 'C', post: 'https://t.me/c/1' } })
});

test('parseOrder: anything unknown is shops first', () => {
    expect(parseOrder('players')).toBe('players');
    expect(parseOrder('mixed')).toBe('mixed');
    expect(parseOrder('shops')).toBe('shops');
    expect(parseOrder(null)).toBe('shops');
    expect(parseOrder('"mixed"')).toBe('shops');
});

describe('offerUah', () => {
    test("a shop's price, a channel's asking price, a player's at their rate or else the NBU's", () => {
        expect(offerUah(shop(75), 41.62)).toBe(75);
        expect(offerUah(channel(80), 41.62)).toBe(80);
        expect(offerUah(player(2.1, 42), 41.62)).toBe(88);
        expect(offerUah(player(1.49), 41.62)).toBe(62);
    });

    test('none without a price or a rate', () => {
        expect(offerUah(shop(null), 41.62)).toBeNull();
        expect(offerUah(player(1.49), null)).toBeNull();
        expect(offerUah(player(undefined), 41.62)).toBeNull();
    });
});

describe('mixedOffers', () => {
    const offers = {
        nbuPlayer: player(1.49), // 62 at 41.62
        best: shop(75),
        post: channel(80),
        ownRate: player(2.1, 42), // 88
        unpriced: shop(null),
        tie: player(75 / 41.62) // 75 at 41.62: after the shop's 75
    };
    const split = () =>
        splitMatches({
            card: 'Sol Ring',
            links: Object.values(offers),
            errors: []
        });

    test("exact matches, players' and channels' offers by UAH, those without one last, a tie to the shop", () => {
        expect(mixedOffers(split(), 41.62)).toEqual([
            offers.nbuPlayer,
            offers.best,
            offers.tie,
            offers.post,
            offers.ownRate,
            offers.unpriced
        ]);
    });

    test("without the NBU's rate, players without their own go last", () => {
        const order = mixedOffers(split(), null);
        expect(order.slice(0, 3)).toEqual([
            offers.best,
            offers.post,
            offers.ownRate
        ]);
        expect(order.slice(3)).toContain(offers.nbuPlayer);
    });
});

test("usesNbuRate: a player's USD price without a rate of their own", () => {
    expect(usesNbuRate([shop(10), player(1.49)])).toBe(true);
    expect(usesNbuRate([shop(10), player(1.49, 42), channel(80)])).toBe(false);
    expect(usesNbuRate([player(undefined)])).toBe(false);
});
