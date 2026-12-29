import { describe, expect, test } from 'bun:test';
import {
    donateCardNumber,
    donateLink,
    supportHandler
} from '@/server/support/support-route';
import { captureLogs } from '../capture-logs';

const logs = captureLogs();

describe('donateCardNumber', () => {
    test('gives the digits, however the number is spaced', () => {
        for (const value of [
            '4242424242424242',
            ' 4242 4242 4242 4242 ',
            '4242-4242-4242-4242'
        ])
            expect(donateCardNumber(value)).toBe('4242424242424242');
        expect(logs).toHaveLength(0);
    });

    test('none when unset or blank', () => {
        expect(donateCardNumber('')).toBeNull();
        expect(donateCardNumber('  ')).toBeNull();
        expect(logs.map((l) => l.level)).toEqual(['info', 'info']);
    });

    test('a mistyped number counts as none, with a warning that leaves it out', () => {
        for (const value of [
            '4242424242424243', // one digit wrong
            '424242424242424', // one missing
            '4242 4242 4242 424x'
        ])
            expect(donateCardNumber(value)).toBeNull();
        expect(logs.map((l) => l.level)).toEqual(['warn', 'warn', 'warn']);
        expect(JSON.stringify(logs)).not.toContain('4242');
    });
});

describe('donateLink', () => {
    test('gives an https link', () => {
        expect(donateLink(' https://www.privat24.ua/send/abc12 ')).toBe(
            'https://www.privat24.ua/send/abc12'
        );
        expect(logs).toHaveLength(0);
    });

    test('none when unset, or, with a warning, when it is anything else', () => {
        expect(donateLink('')).toBeNull();
        for (const value of [
            'privat24.ua/send/abc12',
            'http://privat24.ua/send/abc12',
            'javascript:alert(1)'
        ])
            expect(donateLink(value)).toBeNull();
        expect(logs.map((l) => l.level)).toEqual([
            'info',
            'warn',
            'warn',
            'warn'
        ]);
    });
});

test('GET /api/support answers where donations go, cacheable for five minutes', async () => {
    const support = { cardNumber: '4242424242424242', link: null };
    const res = supportHandler(support)();
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(await res.json()).toEqual(support);
});
