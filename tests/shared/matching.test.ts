import { describe, expect, test } from 'bun:test';
import {
    isArtSeries,
    isExactMatch,
    normalize,
    properName
} from '@/shared/matching';
import type { CardResult } from '@/shared/search-result';

describe('normalize', () => {
    test.each([
        ['Jace, the Mind-Sculptor', 'jace the mind sculptor'],
        ['Æther Vial', 'aether vial'],
        ['æther vial', 'aether vial'],
        ["Lim-Dûl's Vault", 'lim dul s vault'],
        ['  Sol   Ring  ', 'sol ring'],
        ['!!!', '']
    ])('%p → %p', (input, expected) => {
        expect(normalize(input)).toBe(expected);
    });
});

describe('isExactMatch', () => {
    test.each([
        ['Daze', 'Daze'],
        ['Daze (PLST-DD2-23)', 'Daze'], // CartOn set suffix
        ['Counterspell (FDC-61)', 'counterspell'],
        ['Daze — Nemesis #29, Foil, English', 'daze'], // edition suffix
        ['Emeritus of Woe // Demonic Tutor', 'Demonic Tutor'], // either face
        ['Emeritus of Woe // Demonic Tutor', 'Emeritus of Woe'],
        [
            'Emeritus of Woe // Demonic Tutor',
            'Emeritus of Woe // Demonic Tutor'
        ],
        ['Aether Vial', 'Æther Vial'],
        ["Lim-Dûl's Vault", "Lim-Dul's Vault"]
    ])('%p is %p', (listing, query) => {
        expect(isExactMatch(listing, query)).toBe(true);
    });

    test.each([
        ['School Daze', 'Daze'],
        ['Sol Ring', 'Sol'],
        ['Soldier of the Grey Host', 'Sol Ring']
    ])('%p is not %p', (listing, query) => {
        expect(isExactMatch(listing, query)).toBe(false);
    });

    // [listing, searched, the whole card's name]
    test.each([
        ['Demonic Tutor — CMM #1', 'Demonic Tutor', 'Demonic Tutor'],
        ['Fire // Ice (MH2-290)', 'Ice', 'Fire // Ice'], // either face of the card itself
        [
            'Bonecrusher Giant',
            'Bonecrusher Giant',
            'Bonecrusher Giant // Stomp'
        ], // listed by its front face
        ['Fire // Ice', 'fire // ice', 'Fire // Ice'],
        // Magic World repeats a face for some printings
        ['Swamp // Swamp', 'Swamp', 'Swamp'],
        [
            'Scavenger Regent // Exude Toxin // Scavenger Regent',
            'Scavenger Regent',
            'Scavenger Regent // Exude Toxin'
        ]
    ])('%p is %p, the card %p', (listing, query, fullName) => {
        expect(isExactMatch(listing, query, fullName)).toBe(true);
    });

    test.each([
        // a face with another card's name
        ['Emeritus of Woe // Demonic Tutor', 'Demonic Tutor', 'Demonic Tutor'],
        ['Smelt // Herd // Saw', 'Smelt', 'Smelt'],
        ['School Daze', 'Daze', 'Daze']
    ])('%p is not %p, the card %p', (listing, query, fullName) => {
        expect(isExactMatch(listing, query, fullName)).toBe(false);
    });
});

describe('properName', () => {
    const delver = 'Delver of Secrets // Insectile Aberration';
    test.each([
        ['!!!sol ring???', 'Sol Ring', 'Sol Ring'],
        ['LIM-DUL’S VAULT', "Lim-Dûl's Vault", "Lim-Dûl's Vault"],
        // the face or the whole card, whichever was named
        ['insectile aberration', delver, 'Insectile Aberration'],
        ['delver of secrets', delver, 'Delver of Secrets'],
        ['delver of secrets / insectile aberration', delver, delver],
        // not this card's: left alone
        ['sol rng', 'Sol Ring', 'sol rng'],
        ['сол ринг', 'сол ринг', 'сол ринг']
    ])('%p of %p is %p', (name, fullName, expected) => {
        expect(properName(name, fullName)).toBe(expected);
    });
});

describe('isArtSeries', () => {
    const card = (name: string, artSeries?: boolean): CardResult => ({
        shop: 'carton',
        name,
        url: 'https://example.com',
        image: null,
        price: 10,
        artSeries
    });

    test('trusts the parser flag', () => {
        expect(isArtSeries(card('Sol Ring', true))).toBe(true);
    });
    test('falls back to the name', () => {
        expect(isArtSeries(card('Sol Ring — Art Series'))).toBe(true);
        expect(isArtSeries(card('Sol Ring'))).toBe(false);
    });
});
