import { beforeEach, describe, expect, test } from 'bun:test';
import { ListStore, type StoredCard } from '@/server/lists/list-store';
import { UserStore } from '@/server/auth/user-store';
import type { ListLink } from '@/server/lists/list-link';
import {
    TraderListSearcher,
    traderOffer
} from '@/server/lists/trader-list-searcher';
import { openTestDatabase } from '../test-database';

const IMAGE = 'https://cards.scryfall.io/normal/front/sol-ring.jpg';

describe('TraderListSearcher', () => {
    let lists: ListStore;
    let users: UserStore;
    let searcher: TraderListSearcher;
    beforeEach(() => {
        const db = openTestDatabase();
        users = new UserStore(db);
        lists = new ListStore(db);
        searcher = new TraderListSearcher(lists);
        const alice = users.login(
            { telegramId: 1, username: 'alice_mtg', displayName: 'Alice' },
            0
        );
        // an approved list, read at 1_700_000_000_000
        const add = (
            link: ListLink,
            title: string | null,
            cards: StoredCard[]
        ) => {
            const list = lists.submit(alice.id, link, 0)!;
            lists.review(list.id, 'approved', 0);
            lists.saveCards(
                list.id,
                { ...(title && { title }), cards },
                1_700_000_000_000,
                1_800_000_000_000
            );
        };
        add({ source: 'manabox', ref: 'abc' }, 'Trades', [
            {
                name: 'Sol Ring',
                quantity: 2,
                finish: 'foil',
                set: 'c21',
                collectorNumber: '263',
                image: IMAGE,
                usd: 4
            },
            { name: 'Sol Ring', quantity: 1, finish: 'etched', set: 'cmm' }
        ]);
        add({ source: 'mtggoldfish', ref: '42' }, null, [
            {
                name: 'Sol Ring',
                quantity: 1,
                finish: 'nonfoil',
                set: 'rvr',
                variant: 'retro',
                usd: 1.5,
                approxPrice: true
            },
            {
                name: 'Bonecrusher Giant // Stomp',
                quantity: 3,
                finish: 'nonfoil',
                usd: 0.8,
                approxPrice: true
            }
        ]);
    });

    test("a card's rows in approved lists, as offers that open the trader's Telegram, priced in USD", async () => {
        expect(searcher.shop).toBe('traders');
        expect(await searcher.search('Sol Ring')).toEqual([
            {
                shop: 'traders',
                name: 'Sol Ring',
                url: 'https://t.me/alice_mtg',
                image: null,
                price: null,
                stock: 1,
                usdPrice: 1.5,
                approxPrice: true,
                seller: {
                    name: 'Alice',
                    username: 'alice_mtg',
                    list: 'https://www.mtggoldfish.com/deck/42',
                    listTitle: null,
                    updatedAt: 1_700_000_000_000,
                    printing: 'RVR · retro'
                }
            },
            {
                shop: 'traders',
                name: 'Sol Ring',
                url: 'https://t.me/alice_mtg',
                image: IMAGE,
                price: null,
                stock: 2,
                foil: true,
                usdPrice: 4,
                seller: {
                    name: 'Alice',
                    username: 'alice_mtg',
                    list: 'https://manabox.app/decks/abc',
                    listTitle: 'Trades',
                    updatedAt: 1_700_000_000_000,
                    printing: 'C21 · #263'
                }
            },
            // no price: none shown, rather than a guess
            {
                shop: 'traders',
                name: 'Sol Ring',
                url: 'https://t.me/alice_mtg',
                image: null,
                price: null,
                stock: 1,
                foil: true,
                seller: {
                    name: 'Alice',
                    username: 'alice_mtg',
                    list: 'https://manabox.app/decks/abc',
                    listTitle: 'Trades',
                    updatedAt: 1_700_000_000_000,
                    printing: 'CMM · etched'
                }
            }
        ]);
    });

    test("with the trader's exchange rate, priced offers carry it; unpriced ones don't", async () => {
        users.setUsdRate(1, 42);
        const offers = await searcher.search('Sol Ring');
        expect(offers.map((o) => [o.usdPrice, o.usdRate])).toEqual([
            [1.5, 42],
            [4, 42],
            [undefined, undefined]
        ]);
    });

    test("a double-faced card is found by the face shops search for, or the whole card's name", async () => {
        const offers = await searcher.search(
            'Bonecrusher Giant',
            undefined,
            'Bonecrusher Giant // Stomp'
        );
        expect(
            offers.map((o) => [o.name, o.stock, o.seller?.printing])
        ).toEqual([['Bonecrusher Giant // Stomp', 3, null]]);
        expect(await searcher.search('Bonecrusher Giant')).toEqual([]);
        expect(await searcher.search('Black Lotus')).toEqual([]);
    });
});

test('a list from a chat says where it was posted, until its poster signs in (ADR 0015)', () => {
    const offer = {
        listId: 1,
        source: 'mtggoldfish',
        ref: '42',
        title: null,
        fetchedAt: 0,
        username: 'poster',
        displayName: 'Poster',
        name: 'Sol Ring',
        quantity: 1,
        finish: 'nonfoil',
        set: null,
        collectorNumber: null,
        variant: null,
        image: null,
        usd: null,
        approxPrice: false,
        usdRate: null,
        postUrl: 'https://t.me/mtgtradeukraine/10',
        chatTitle: 'Торговий майданчик MTG',
        joined: false
    } as const;
    expect(traderOffer(offer).seller?.fromChat).toEqual({
        chat: 'Торговий майданчик MTG',
        post: 'https://t.me/mtgtradeukraine/10'
    });
    expect(traderOffer({ ...offer, joined: true }).seller).not.toHaveProperty(
        'fromChat'
    );
    expect(
        traderOffer({ ...offer, postUrl: null, chatTitle: null }).seller
    ).not.toHaveProperty('fromChat');
});
