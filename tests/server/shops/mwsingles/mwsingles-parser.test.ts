import { describe, expect, test } from 'bun:test';
import {
    parseMwsingles,
    type MwsinglesLine,
    type MwsinglesReview,
    type MwsinglesVariant
} from '@/server/shops/mwsingles/mwsingles-parser';
import { isExactMatch } from '@/shared/matching';
import { expectWellFormed, json } from '../../parser-fixtures';

const base = 'https://mwsingles.com';

const lines = async () =>
    ((await json('mwsingles-review.json')) as MwsinglesReview).lines!;

const variant: MwsinglesVariant = {
    card_id: 'c1',
    printing_id: 'p1',
    name: 'Sol Ring',
    set_name: 'Commander Masters',
    collector_number: '395',
    language: 'ja',
    finish: 'etched',
    condition: 'LP',
    image_url: 'https://cards.scryfall.io/normal/front/x.jpg',
    price_minor: 35550,
    available: 2
};

describe('mwsingles', () => {
    test('decklist check: one result per in-stock variant, linked to its printing and finish', async () => {
        const results = (await lines()).flatMap((line) =>
            parseMwsingles(line, base)
        );
        expectWellFormed(results, 'mwsingles');
        for (const r of results) {
            expect(r.url).toMatch(
                /^https:\/\/mwsingles\.com\/cards\/[^?]+\?printing=[^&]+&finish=/
            );
            expect(r.stock).toBeDefined();
        }
        expect(results).toMatchSnapshot();
    });

    // the line names one face; the candidate is the whole card
    test('a double-faced card found by either face matches the face searched', async () => {
        const [, , egon, ondu] = await lines();
        for (const [line, face] of [
            [egon, 'Egon, God of Death'],
            [ondu, 'Ondu Skyruins']
        ] as const) {
            const results = parseMwsingles(line!, base);
            expect(results.length).toBeGreaterThan(0);
            expect(results.every((r) => isExactMatch(r.name, face))).toBe(true);
        }
    });

    test('a card out of stock gives no results', async () => {
        const lotus = (await lines()).find((l) => l.name === 'Black Lotus')!;
        expect(parseMwsingles(lotus, base)).toEqual([]);
    });

    // A response without the shape the parser expects must give [], not throw and fail the whole shop.
    test('unexpected response → []', () => {
        expect(parseMwsingles({}, base)).toEqual([]);
        expect(parseMwsingles(null as unknown as MwsinglesLine, base)).toEqual(
            []
        );
    });

    test('names a special finish; price is in kopiyky; skips sold-out variants', () => {
        expect(
            parseMwsingles(
                {
                    candidates: [
                        {
                            name: 'Sol Ring',
                            image_url: null,
                            variants: [
                                variant,
                                {
                                    ...variant,
                                    printing_id: 'p2',
                                    finish: 'nonfoil',
                                    price_minor: null,
                                    language: null,
                                    condition: '',
                                    collector_number: null,
                                    image_url: null,
                                    name: null
                                },
                                { ...variant, printing_id: 'p3', available: 0 },
                                {
                                    ...variant,
                                    printing_id: 'p4',
                                    price_minor: 0
                                }
                            ]
                        }
                    ]
                },
                base
            )
        ).toEqual([
            {
                shop: 'mwsingles',
                name: 'Sol Ring — Commander Masters #395, Etched',
                url: 'https://mwsingles.com/cards/c1?printing=p1&finish=etched',
                image: 'https://cards.scryfall.io/normal/front/x.jpg',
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
                url: 'https://mwsingles.com/cards/c1?printing=p2&finish=nonfoil',
                image: null,
                price: null,
                artSeries: false,
                stock: 2,
                foil: false,
                language: undefined,
                condition: undefined
            },
            {
                shop: 'mwsingles',
                name: 'Sol Ring — Commander Masters #395, Etched',
                url: 'https://mwsingles.com/cards/c1?printing=p4&finish=etched',
                image: 'https://cards.scryfall.io/normal/front/x.jpg',
                // 0 is unknown, never a price that wins
                price: null,
                artSeries: false,
                stock: 2,
                foil: true,
                language: 'JA',
                condition: 'LP'
            }
        ]);
    });

    test('a variant with no finish is non-foil; one without a card or printing id is skipped', () => {
        const results = parseMwsingles(
            {
                candidates: [
                    {
                        name: 'Opt',
                        image_url: 'https://cards.scryfall.io/opt.jpg',
                        variants: [
                            { ...variant, finish: null, image_url: null },
                            { ...variant, card_id: '' },
                            { ...variant, printing_id: '' }
                        ]
                    },
                    { name: '', variants: [variant] }
                ]
            },
            base
        );
        expect(results).toHaveLength(1);
        expect(results[0]).toMatchObject({
            foil: false,
            image: 'https://cards.scryfall.io/opt.jpg',
            url: 'https://mwsingles.com/cards/c1?printing=p1&finish=nonfoil'
        });
    });
});
