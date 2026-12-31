import { expect, test } from 'bun:test';
import {
    CARDS,
    CARDS_ACCUSATIVE,
    FILES,
    FILES_LOCATIVE,
    plural,
    SHOPS,
    SHOPS_LOCATIVE,
    tooManySearches
} from '@/shared/i18n';

test.each([
    [1, '1 карта'],
    [2, '2 карти'],
    [5, '5 карт'],
    [11, '11 карт'],
    [21, '21 карта'],
    [22, '22 карти'],
    [25, '25 карт']
])('plural(%p, CARDS)', (n, expected) => {
    expect(plural(n, CARDS)).toBe(expected);
});

test.each([
    ['20', 'забагато пошуків, спробуйте ще раз за 20 с'],
    ['89.5', 'забагато пошуків, спробуйте ще раз за 90 с'],
    ['90', 'забагато пошуків, спробуйте ще раз за 2 хв'],
    ['600', 'забагато пошуків, спробуйте ще раз за 10 хв'],
    [null, 'забагато пошуків, спробуйте трохи пізніше'],
    ['soon', 'забагато пошуків, спробуйте трохи пізніше']
])('tooManySearches(%p)', (retryAfter, expected) => {
    expect(tooManySearches(retryAfter)).toBe(expected);
});

test('FILES is genitive: "з 1 файлу", "з 2 файлів"', () => {
    expect(plural(1, FILES)).toBe('1 файлу');
    expect(plural(2, FILES)).toBe('2 файлів');
});

test('CARDS_ACCUSATIVE: "шукаємо 1 карту", "2 карти", "5 карт", "21 карту"', () => {
    expect([1, 2, 5, 11, 21].map((n) => plural(n, CARDS_ACCUSATIVE))).toEqual([
        '1 карту',
        '2 карти',
        '5 карт',
        '11 карт',
        '21 карту'
    ]);
});

test('FILES_LOCATIVE: "у 2 файлах", "у 5 файлах", "у 21 файлі"', () => {
    expect([2, 5, 21].map((n) => plural(n, FILES_LOCATIVE))).toEqual([
        '2 файлах',
        '5 файлах',
        '21 файлі'
    ]);
});

test('SHOPS: "1 магазин", "3 магазини", "5 магазинів"', () => {
    expect(plural(1, SHOPS)).toBe('1 магазин');
    expect(plural(3, SHOPS)).toBe('3 магазини');
    expect(plural(5, SHOPS)).toBe('5 магазинів');
});

test('SHOPS_LOCATIVE: "в 1 магазині", "в 3 магазинах", "в 9 магазинах"', () => {
    expect(plural(1, SHOPS_LOCATIVE)).toBe('1 магазині');
    expect(plural(3, SHOPS_LOCATIVE)).toBe('3 магазинах');
    expect(plural(9, SHOPS_LOCATIVE)).toBe('9 магазинах');
});
