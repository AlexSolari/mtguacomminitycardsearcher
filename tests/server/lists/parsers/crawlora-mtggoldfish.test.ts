import { describe, expect, test } from 'bun:test';
import { MAX_QUANTITY } from '@/server/lists/list-card';
import { parseCrawloraMtggoldfish } from '@/server/lists/parsers/crawlora-mtggoldfish';
import { parseMtggoldfish } from '@/server/lists/parsers/mtggoldfish';
import { html } from '../../parser-fixtures';

type Card = { card_id?: unknown; name?: unknown; set_code?: unknown };
const answer = (
    cards: { quantity?: unknown; card?: Card; section?: string }[]
) => JSON.stringify({ code: 200, msg: 'OK', data: { id: '1', cards } });
const row = (quantity: unknown, card: Card, section = 'main') => ({
    quantity,
    section,
    card
});

describe('crawlora-mtggoldfish', () => {
    test("deck answer: the same rows as the proxy printer's page of the deck", async () => {
        const list = parseCrawloraMtggoldfish(
            await html('crawlora-mtggoldfish-deck.json')
        );
        expect(list).not.toBeNull();
        expect(list!.cards.length).toBeGreaterThan(10);
        expect(list!.cards.some((c) => c.finish === 'foil')).toBe(true);
        expect(list!.cards.some((c) => c.finish === 'etched')).toBe(true);
        expect(list!.cards.some((c) => c.promo)).toBe(true);
        expect(list).toMatchSnapshot();
        // both fixtures are deck 6906342, in another order; refreshed apart, they may differ, and this says so
        const proxies = parseMtggoldfish(
            await html('mtggoldfish-proxies.html')
        );
        const sorted = (cards: object[]) =>
            cards.map((c) => JSON.stringify(c)).sort();
        expect(sorted(list!.cards)).toEqual(sorted(proxies!.cards));
    });

    test('an answer as Crawlora sends it: the fields it adds are ignored', () => {
        const body = JSON.stringify({
            code: 200,
            msg: 'OK',
            data: {
                id: '8037058',
                type: 'paper',
                currency: 'USD',
                cards: [
                    {
                        section: 'main',
                        category: 'Creatures',
                        quantity: 4,
                        card: {
                            name: 'Llanowar Elves',
                            card_id: 'Llanowar Elves [FDN]',
                            card_path: '/price/foundations/227/llanowar-elves',
                            set_code: 'FDN'
                        },
                        price: 1.4
                    }
                ],
                main_count: 60,
                sideboard_count: 15,
                total_price: 234.2,
                fetched_at: '2026-11-16T00:00:00Z'
            }
        });
        expect(parseCrawloraMtggoldfish(body)).toEqual({
            cards: [
                {
                    name: 'Llanowar Elves',
                    quantity: 4,
                    finish: 'nonfoil',
                    set: 'fdn'
                }
            ]
        });
    });

    test("reads each row's card_id as the proxy printer's line: treatment, set, promo group and finish", () => {
        expect(
            parseCrawloraMtggoldfish(
                answer([
                    row(1, {
                        card_id: 'Sacred Foundry <retro> [RVR]',
                        name: 'Sacred Foundry',
                        set_code: 'RVR'
                    }),
                    row(2, {
                        card_id: 'Boseiju, Who Endures [NEO]',
                        name: 'Boseiju, Who Endures'
                    }),
                    row(1, {
                        card_id: 'Lotus Bloom [PRM-PRE] (F)',
                        name: 'Lotus Bloom'
                    }),
                    row(3, {
                        card_id:
                            'Cauldron Familiar &lt;Store Championship&gt; [PRM-MSC]',
                        name: 'Cauldron Familiar'
                    }),
                    row(1, {
                        card_id: "Gaea's Will <retro> [MH2] (FE)",
                        name: "Gaea's Will"
                    })
                ])
            )
        ).toEqual({
            cards: [
                {
                    name: 'Sacred Foundry',
                    quantity: 1,
                    finish: 'nonfoil',
                    set: 'rvr',
                    variant: 'retro'
                },
                {
                    name: 'Boseiju, Who Endures',
                    quantity: 2,
                    finish: 'nonfoil',
                    set: 'neo'
                },
                {
                    name: 'Lotus Bloom',
                    quantity: 1,
                    finish: 'foil',
                    promo: 'PRE',
                    variant: 'promo'
                },
                {
                    name: 'Cauldron Familiar',
                    quantity: 3,
                    finish: 'nonfoil',
                    promo: 'MSC',
                    variant: 'Store Championship'
                },
                {
                    name: "Gaea's Will",
                    quantity: 1,
                    finish: 'etched',
                    set: 'mh2',
                    variant: 'retro'
                }
            ]
        });
    });

    test("a card_id that isn't the card's printing gives way to name and set_code", () => {
        expect(
            parseCrawloraMtggoldfish(
                answer([
                    row(1, {
                        card_id: '12345',
                        name: 'Sol Ring',
                        set_code: 'C21'
                    }),
                    row(1, { name: 'Anger' }),
                    row(1, { card_id: 'Opt [ELD]' })
                ])
            )!.cards
        ).toEqual([
            { name: 'Sol Ring', quantity: 1, finish: 'nonfoil', set: 'c21' },
            { name: 'Anger', quantity: 1, finish: 'nonfoil' },
            { name: 'Opt', quantity: 1, finish: 'nonfoil', set: 'eld' }
        ]);
    });

    test('every section counts: a printing in two adds up; rows without a quantity or a card are left out', () => {
        const card = { card_id: 'Opt [ELD]', name: 'Opt' };
        expect(
            parseCrawloraMtggoldfish(
                answer([
                    row(2, card),
                    row(1, card, 'sideboard'),
                    row(0, card),
                    row('3', card),
                    row(1.5, card),
                    row(1, {}),
                    { quantity: 1 },
                    row(99_999, { name: 'Island' })
                ])
            )!.cards
        ).toEqual([
            { name: 'Opt', quantity: 3, finish: 'nonfoil', set: 'eld' },
            { name: 'Island', quantity: MAX_QUANTITY, finish: 'nonfoil' }
        ]);
    });

    test('an answer without a card list is null; a deck without cards is an empty list', () => {
        expect(
            parseCrawloraMtggoldfish('<html>Just a moment…</html>')
        ).toBeNull();
        expect(
            parseCrawloraMtggoldfish(
                JSON.stringify({ code: 404, msg: 'Not Found', data: null })
            )
        ).toBeNull();
        expect(parseCrawloraMtggoldfish('null')).toBeNull();
        expect(parseCrawloraMtggoldfish(answer([]))).toEqual({ cards: [] });
    });
});
