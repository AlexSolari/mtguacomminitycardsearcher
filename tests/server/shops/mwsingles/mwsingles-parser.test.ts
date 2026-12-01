import { describe, expect, test } from 'bun:test';
import {
    parseMwsingles,
    snapshotOffers,
    type MwsinglesOffer,
    type MwsinglesSnapshot
} from '@/server/shops/mwsingles/mwsingles-parser';
import { isExactMatch } from '@/shared/matching';
import { expectWellFormed, json } from '../../parser-fixtures';

const base = 'https://mwsingles.com';

const offers = async () =>
    snapshotOffers(
        (await json('mwsingles-inventory.json')) as MwsinglesSnapshot
    );

const offer: MwsinglesOffer = {
    stock_id: 's1',
    card_id: 'c1',
    printing_id: 'p1',
    game: 'mtg',
    name: 'Sol Ring',
    is_token: false,
    set_name: 'Commander Masters',
    collector_number: '395',
    language: 'ja',
    finish: 'etched',
    condition: 'LP',
    available_quantity: 2,
    price_minor: 35550,
    currency: 'UAH',
    image_url: 'https://mwsingles.com/api/media/x.webp',
    product_url: 'https://mwsingles.com/cards/c1?printing=p1&finish=etched'
};

describe('mwsingles', () => {
    test('inventory: one result per offer, linked to its product page', async () => {
        const results = parseMwsingles(await offers(), base);
        expectWellFormed(results, 'mwsingles');
        for (const r of results) {
            expect(r.url).toMatch(
                /^https:\/\/mwsingles\.com\/cards\/[^?]+\?printing=[^&]+&finish=/
            );
            expect(r.stock).toBeDefined();
        }
        expect(results).toMatchSnapshot();
    });

    test('a double-faced card matches either face', async () => {
        const dfc = (await offers()).find((o) => o.name?.includes(' // '))!;
        const [front, back] = dfc.name!.split(' // ') as [string, string];
        const [result] = parseMwsingles([dfc], base);
        expect(isExactMatch(result!.name, front)).toBe(true);
        expect(isExactMatch(result!.name, back)).toBe(true);
    });

    test('names a special finish, keeps the card language, price in kopiyky', () => {
        expect(
            parseMwsingles(
                [
                    offer,
                    {
                        ...offer,
                        stock_id: 's2',
                        finish: 'nonfoil',
                        price_minor: null,
                        language: null,
                        condition: '',
                        collector_number: null,
                        image_url: null,
                        product_url:
                            'https://mwsingles.com/cards/c1?printing=p1&finish=nonfoil'
                    },
                    // 0 is unknown, never a price that wins
                    { ...offer, stock_id: 's3', price_minor: 0 },
                    // a price in another currency isn't read as hryvnias
                    { ...offer, stock_id: 's4', currency: 'USD' }
                ],
                base
            )
        ).toEqual([
            {
                shop: 'mwsingles',
                name: 'Sol Ring — Commander Masters #395, Etched',
                url: 'https://mwsingles.com/cards/c1?printing=p1&finish=etched',
                image: 'https://mwsingles.com/api/media/x.webp',
                price: 355.5,
                artSeries: false,
                stock: 2,
                foil: true,
                language: 'JA',
                condition: 'LP'
            },
            {
                shop: 'mwsingles',
                name: 'Sol Ring — Commander Masters',
                url: 'https://mwsingles.com/cards/c1?printing=p1&finish=nonfoil',
                image: null,
                price: null,
                artSeries: false,
                stock: 2,
                foil: false,
                language: undefined,
                condition: undefined
            },
            expect.objectContaining({ price: null }),
            expect.objectContaining({ price: null })
        ]);
    });

    test('skips tokens, other games, sold-out offers and ones without a name', () => {
        expect(
            parseMwsingles(
                [
                    { ...offer, is_token: true },
                    { ...offer, game: 'lorcana' },
                    { ...offer, available_quantity: 0 },
                    { ...offer, available_quantity: undefined },
                    { ...offer, name: '' }
                ],
                base
            )
        ).toEqual([]);
    });

    test("a link that's missing or leaves the shop is built from the ids", () => {
        const urls = parseMwsingles(
            [
                { ...offer, finish: null, product_url: null },
                { ...offer, product_url: 'https://evil.example/cards/c1' },
                { ...offer, printing_id: undefined, product_url: null },
                { ...offer, card_id: undefined, product_url: null }
            ],
            base
        ).map((r) => r.url);
        expect(urls).toEqual([
            'https://mwsingles.com/cards/c1?printing=p1&finish=nonfoil',
            'https://mwsingles.com/cards/c1?printing=p1&finish=etched',
            'https://mwsingles.com/cards/c1?finish=etched'
        ]);
    });

    test('unexpected offers → []', () => {
        expect(parseMwsingles([], base)).toEqual([]);
        expect(
            parseMwsingles(null as unknown as MwsinglesOffer[], base)
        ).toEqual([]);
        expect(
            parseMwsingles([null as unknown as MwsinglesOffer], base)
        ).toEqual([]);
    });
});

describe('snapshotOffers', () => {
    test('an empty snapshot is an empty shop', () => {
        expect(
            snapshotOffers({ schema_version: 1, offer_count: 0, offers: [] })
        ).toEqual([]);
    });

    test('refuses another schema, a body without offers, or one cut short', () => {
        for (const [snapshot, message] of [
            [
                { schema_version: 2, offers: [] },
                'unsupported inventory schema 2'
            ],
            [null, 'unsupported inventory schema undefined'],
            [{ schema_version: 1 }, 'inventory without offers'],
            [
                { schema_version: 1, offer_count: 3, offers: [offer] },
                'inventory has 1 offers of 3'
            ]
        ] as const)
            expect(() => snapshotOffers(snapshot as MwsinglesSnapshot)).toThrow(
                message
            );
    });
});
