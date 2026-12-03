import { expect, test } from 'bun:test';
import {
    isSearchableName,
    MAX_NAME_LENGTH
} from '@/server/search/searchable-name';

test('a name that could be a card is searchable', () => {
    expect(isSearchableName('Sol Ring')).toBe(true);
    expect(isSearchableName('Æther Vial')).toBe(true);
    expect(isSearchableName('x'.repeat(MAX_NAME_LENGTH))).toBe(true);
});

test('too long, an injection probe, or nothing to search is not', () => {
    expect(isSearchableName('x'.repeat(MAX_NAME_LENGTH + 1))).toBe(false);
    for (const name of ['${7*7}', '<script>', '{{x}}', 'a=1', '!!!', ''])
        expect(isSearchableName(name), name).toBe(false);
});
