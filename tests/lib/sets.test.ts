import { describe, expect, test } from 'bun:test';
import { toggled } from '@/lib/sets';

describe('toggled', () => {
    test('adds an item that is missing', () => {
        expect([...toggled(new Set([1]), 2)]).toEqual([1, 2]);
    });

    test('removes an item that is there', () => {
        expect([...toggled(new Set(['a', 'b']), 'a')]).toEqual(['b']);
    });

    test('leaves the original set alone', () => {
        const set = new Set([1]);
        const next = toggled(set, 1);
        expect(next).not.toBe(set);
        expect([...set]).toEqual([1]);
    });
});
