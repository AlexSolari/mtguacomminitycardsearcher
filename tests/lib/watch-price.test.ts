import { describe, expect, test } from 'bun:test';
import { MAX_WATCH_PRICE } from '@/shared/watches';
import { typedPrice } from '@/lib/watch-price';

describe('typedPrice', () => {
    test('reads whole hryvnias; nothing typed is any price', () => {
        expect(typedPrice(' 300 ')).toBe(300);
        expect(typedPrice(String(MAX_WATCH_PRICE))).toBe(MAX_WATCH_PRICE);
        expect(typedPrice('  ')).toBeNull();
    });

    test('refuses what isn’t a price the server takes', () => {
        for (const text of ['0', '12.5', '-3', '1 000', 'abc'])
            expect(typedPrice(text)).toBeUndefined();
        expect(typedPrice(String(MAX_WATCH_PRICE + 1))).toBeUndefined();
    });
});
