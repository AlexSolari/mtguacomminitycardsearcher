import { describe, expect, test } from 'bun:test';
import {
    formatCardList,
    MAX_COUNT,
    parseCardList,
    replaceLink
} from '@/lib/decklist';

describe('parseCardList', () => {
    test('plain names count once each', () => {
        expect(parseCardList('Lightning Bolt\nCounterspell').cards).toEqual([
            { name: 'Lightning Bolt', count: 1 },
            { name: 'Counterspell', count: 1 }
        ]);
    });

    test('quantities: "4", "4x", "4 x"', () => {
        expect(
            parseCardList('4 Lightning Bolt\n3x Counterspell\n2 x Daze').cards
        ).toEqual([
            { name: 'Lightning Bolt', count: 4 },
            { name: 'Counterspell', count: 3 },
            { name: 'Daze', count: 2 }
        ]);
    });

    test('repeats add up, ignoring case; the first spelling wins', () => {
        expect(parseCardList('2 Sol Ring\n1 sol ring').cards).toEqual([
            { name: 'Sol Ring', count: 3 }
        ]);
    });

    test('repeats match the way the server does: diacritics, æ and punctuation', () => {
        expect(
            parseCardList(
                '1 Æther Vial\n2 Aether Vial\n1 Lim-Dûl the Necromancer\n1 Lim-Dul the Necromancer'
            ).cards
        ).toEqual([
            { name: 'Æther Vial', count: 3 },
            { name: 'Lim-Dûl the Necromancer', count: 2 }
        ]);
    });

    test('names with nothing searchable are dropped', () => {
        expect(parseCardList('2 ???\n!!!\nSol Ring').cards).toEqual([
            { name: 'Sol Ring', count: 1 }
        ]);
    });

    test('Arena set codes, collector numbers and foil markers are stripped', () => {
        expect(
            parseCardList('1 Sol Ring (C21) 263\n1 Fire // Ice (MH3) 290 *F*')
                .cards
        ).toEqual([
            { name: 'Sol Ring', count: 1 },
            { name: 'Fire // Ice', count: 1 }
        ]);
    });

    test("MTGGoldfish's treatments, set codes and finishes are stripped", () => {
        expect(
            parseCardList(
                [
                    '1 Realm of Koh [TLA]',
                    '1 Brilliant Restoration [NEO] (F)',
                    "1 Gaea's Will <retro> [MH2] (FE)",
                    '3 Cauldron Familiar <Store Championship> [PRM-MSC]'
                ].join('\n')
            ).cards
        ).toEqual([
            { name: 'Realm of Koh', count: 1 },
            { name: 'Brilliant Restoration', count: 1 },
            { name: "Gaea's Will", count: 1 },
            { name: 'Cauldron Familiar', count: 3 }
        ]);
    });

    test('skips section headers, comments and blank lines; strips "SB:"', () => {
        const text = [
            'Deck',
            '4 Lightning Bolt',
            '',
            '// a comment',
            '# another',
            'Sideboard',
            'SB: 2 Pyroblast',
            'Commander'
        ].join('\r\n');
        expect(parseCardList(text).cards).toEqual([
            { name: 'Lightning Bolt', count: 4 },
            { name: 'Pyroblast', count: 2 }
        ]);
    });

    test.each([
        'SIDEBOARD:',
        'Deck:',
        'Mainboard',
        'Sideboard (15)',
        'Commander (1):',
        'Creatures (24)',
        'Creature (1)',
        'Lands:',
        'Instants and Sorceries (10)',
        'Artifacts, Enchantments & Planeswalkers (3)',
        'Other Spells (12)',
        'Non-Creature Spells:'
    ])('"%s" is a section header', (header) => {
        expect(parseCardList(`${header}\n4 Opt`).cards).toEqual([
            { name: 'Opt', count: 4 }
        ]);
    });

    test('a card type alone is a name: "Lands" and "Spells" are cards', () => {
        expect(parseCardList('Lands\n2 Spells\nLand Tax').cards).toEqual([
            { name: 'Lands', count: 1 },
            { name: 'Spells', count: 2 },
            { name: 'Land Tax', count: 1 }
        ]);
    });

    test.each([
        'Lightning Bolt x4',
        'Lightning Bolt X4',
        'Lightning Bolt (M10) x4',
        'Lightning Bolt (M10) 146 x4',
        'Lightning Bolt x4 (M10) 146',
        'Lightning Bolt [M10] (F) x4',
        'SB: Lightning Bolt x4',
        'x4 Lightning Bolt',
        // a Cyrillic х, from a Ukrainian keyboard
        '4х Lightning Bolt',
        'Lightning Bolt х4'
    ])('"%s" is four copies', (line) => {
        expect(parseCardList(line).cards).toEqual([
            { name: 'Lightning Bolt', count: 4 }
        ]);
    });

    test('no real card is taken for a header, or loses part of its name to a count', async () => {
        const { cards } = (await Bun.file(
            'src/server/scryfall/card-names.json'
        ).json()) as { cards: (string | string[])[] };
        // "1996 World Champion" reads as a count, "Name Dropping" as Arena's deck name, and "Captain (Rank)" as a set
        const names = cards
            .flat()
            .filter((n) => /[a-z]{2}/i.test(n) && !/^(\d+|name) |\)$/i.test(n));
        expect(names.length).toBeGreaterThan(30_000);
        const misread = names.filter((name) =>
            [name, `4 ${name}`, `${name} x4`].some((line, i) => {
                const [card, ...more] = parseCardList(line).cards;
                return (
                    more.length > 0 ||
                    card?.name !== name ||
                    card.count !== (i === 0 ? 1 : 4)
                );
            })
        );
        expect(misread).toEqual([]);
    });

    test('counts are capped at MAX_COUNT, whether one line is past it or repeats add up past it', () => {
        const text = [
            '100000000000000000000000000000000000000 Sol Ring',
            '6000 Opt',
            '6000x Opt',
            '9999 Shock'
        ].join('\n');
        expect(parseCardList(text).cards).toEqual([
            { name: 'Sol Ring', count: MAX_COUNT },
            { name: 'Opt', count: MAX_COUNT },
            { name: 'Shock', count: 9999 }
        ]);
    });

    test('links are returned separately', () => {
        const parsed = parseCardList(
            'https://www.mtggoldfish.com/deck/123\nSol Ring'
        );
        expect(parsed.links).toEqual(['https://www.mtggoldfish.com/deck/123']);
        expect(parsed.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
    });
});

test('formatCardList round-trips through parseCardList', () => {
    const cards = [
        { name: 'Lightning Bolt', count: 4 },
        { name: 'Fire // Ice', count: 1 }
    ];
    expect(formatCardList(cards)).toBe('4 Lightning Bolt\n1 Fire // Ice');
    expect(parseCardList(formatCardList(cards)).cards).toEqual(cards);
});

test('replaceLink puts the cards on the link’s line, leaving the rest', () => {
    const link = 'https://moxfield.com/decks/abc';
    expect(
        replaceLink(`Opt\r\n  ${link}  \nShock`, link, [
            { name: 'Lightning Bolt', count: 4 },
            { name: 'Sol Ring', count: 1 }
        ])
    ).toBe('Opt\n4 Lightning Bolt\n1 Sol Ring\nShock');
    expect(replaceLink('Opt', link, [{ name: 'Shock', count: 1 }])).toBe('Opt');
});
