import { describe, expect, test } from 'bun:test';
import {
    abs,
    asString,
    capitalize,
    decodeEntities,
    finishLabel,
    isArtSeriesSet,
    languageCode,
    mergeAlike,
    toPrice,
    toStock,
    withEdition
} from '@/server/shops/parse-helpers';
import type { CardResult } from '@/shared/search-result';

describe('toPrice', () => {
    test.each([
        [124, 124],
        ['183.00', 183],
        ['99.50', 99.5]
    ])('%p → %p', (input, expected) => {
        expect(toPrice(input)).toBe(expected);
    });

    // none of these may become 0 ₴, which would win best price
    test.each([
        0,
        '0.00',
        -5,
        null,
        undefined,
        '',
        '—',
        NaN,
        Infinity,
        true,
        {}
    ])('%p → null', (input) => {
        expect(toPrice(input)).toBeNull();
    });
});

describe('decodeEntities', () => {
    test('named and numeric entities', () => {
        expect(
            decodeEntities('Fire &amp; Ice &quot;x&quot; &#39;y&#39; &#x2014;')
        ).toBe('Fire & Ice "x" \'y\' —');
    });
    test('decodes once: "&amp;lt;" stays "&lt;"', () => {
        expect(decodeEntities('&amp;lt;')).toBe('&lt;');
    });
    test('out-of-range code points become �', () => {
        expect(decodeEntities('&#99999999;')).toBe('�');
    });
});

describe('abs', () => {
    test('resolves against the base, decoding entities', () => {
        expect(abs('https://shop.ua', '/cards?a=1&amp;b=2')).toBe(
            'https://shop.ua/cards?a=1&b=2'
        );
    });
    test('keeps absolute URLs', () => {
        expect(abs('https://shop.ua', 'https://cdn.ua/x.jpg')).toBe(
            'https://cdn.ua/x.jpg'
        );
    });
    test('no path → null', () => {
        expect(abs('https://shop.ua', undefined)).toBeNull();
        expect(abs('https://shop.ua', '')).toBeNull();
    });
    // one odd link mustn't fail the whole parse
    test("a path that isn't a URL → null, not a throw", () => {
        expect(abs('https://shop.ua', 'http://[')).toBeNull();
    });
});

test('asString: a string, or undefined for anything else', () => {
    expect(asString('Sol Ring')).toBe('Sol Ring');
    expect(asString('')).toBe('');
    for (const v of [undefined, null, 42, true, {}, ['a']])
        expect(asString(v)).toBeUndefined();
});

describe('languageCode', () => {
    test.each([
        ['English', 'EN'],
        ['en', 'EN'],
        [' Simplified Chinese ', 'ZHS'],
        ['ukrainian', 'UK']
    ])('%p → %p', (input, expected) => {
        expect(languageCode(input)).toBe(expected);
    });
    test.each(['Klingon', '', null, undefined])('%p → undefined', (input) => {
        expect(languageCode(input)).toBeUndefined();
    });
});

describe('withEdition', () => {
    test('name — set #number, then the details, leaving out empty parts', () => {
        expect(
            withEdition('Sol Ring', 'Commander Masters', '1', 'Etched', false)
        ).toBe('Sol Ring — Commander Masters #1, Etched');
        expect(withEdition('Sol Ring', 'Fallout', 359)).toBe(
            'Sol Ring — Fallout #359'
        );
        expect(withEdition('Boltwave', 'Foundations', null, 'Etched')).toBe(
            'Boltwave — Foundations, Etched'
        );
        expect(withEdition('Opt', null, '12', null, 'Promo')).toBe(
            'Opt — #12, Promo'
        );
        expect(withEdition('Opt', '', undefined, undefined, 'Promo')).toBe(
            'Opt — Promo'
        );
    });

    test('with no edition at all, the name is as it is', () => {
        expect(withEdition('Opt', undefined)).toBe('Opt');
        expect(withEdition('Opt', null, '', false, null)).toBe('Opt');
    });
});

test('capitalize', () => {
    expect(capitalize('etched')).toBe('Etched');
    expect(capitalize('Showcase')).toBe('Showcase');
    expect(capitalize('')).toBe('');
});

test('isArtSeriesSet: a set named "… Art Series", as a whole phrase', () => {
    expect(isArtSeriesSet('Modern Horizons 3 Art Series')).toBe(true);
    expect(isArtSeriesSet('art series: dominaria')).toBe(true);
    expect(isArtSeriesSet('Commander Masters')).toBe(false);
    expect(isArtSeriesSet('Smart Seriesless')).toBe(false);
    expect(isArtSeriesSet(null)).toBe(false);
    expect(isArtSeriesSet(undefined)).toBe(false);
});

describe('toStock', () => {
    test.each([
        [3, 3],
        ['2', 2]
    ])('%p → %p', (input, expected) => {
        expect(toStock(input)).toBe(expected);
    });

    // none of these is in stock
    test.each([0, -1, null, undefined, '', 'many', NaN, true, {}])(
        '%p → null',
        (input) => {
            expect(toStock(input)).toBeNull();
        }
    );
});

test('finishLabel names special finishes, not nonfoil or plain foil', () => {
    expect(finishLabel('etched')).toBe('Etched');
    expect(finishLabel('halo')).toBe('Halo');
    for (const plain of ['nonfoil', 'none', 'foil', '', null, undefined])
        expect(finishLabel(plain), String(plain)).toBeNull();
});

describe('mergeAlike', () => {
    const offer = (o: Partial<CardResult> & { stock: number }) => ({
        shop: 'manavault' as const,
        name: 'Sol Ring',
        url: 'https://shop.example/sol-ring',
        image: null,
        price: 50,
        ...o
    });

    test('adds up the stock of offers alike in everything else, in first-seen order', () => {
        const input = [
            offer({ stock: 1 }),
            offer({ stock: 2, foil: true }),
            offer({ stock: 3 })
        ];
        expect(mergeAlike(input)).toEqual([
            offer({ stock: 4 }),
            offer({ stock: 2, foil: true })
        ]);
        // the input is left as it was
        expect(input[0]!.stock).toBe(1);
    });

    test('a different price, condition or link keeps an offer apart', () => {
        const input = [
            offer({ stock: 1 }),
            offer({ stock: 1, price: 60 }),
            offer({ stock: 1, condition: 'LP' }),
            offer({ stock: 1, url: 'https://shop.example/other' })
        ];
        expect(mergeAlike(input)).toEqual(input);
    });
});
