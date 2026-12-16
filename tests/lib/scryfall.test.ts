import { describe, expect, test } from 'bun:test';
import { scryfallImage, scryfallPage } from '@/lib/scryfall';

describe('scryfall links', () => {
    test("the card's image by its exact name, in the size asked", () => {
        const url = new URL(scryfallImage('Fire // Ice', 'small'));
        expect(url.origin + url.pathname).toBe(
            'https://api.scryfall.com/cards/named'
        );
        expect(Object.fromEntries(url.searchParams)).toEqual({
            exact: 'Fire // Ice',
            format: 'image',
            version: 'small'
        });
    });

    test('its page, as a search for exactly that name', () => {
        const url = new URL(scryfallPage('Thor, God of Thunder'));
        expect(url.origin + url.pathname).toBe('https://scryfall.com/search');
        expect(url.searchParams.get('q')).toBe('!"Thor, God of Thunder"');
    });
});
