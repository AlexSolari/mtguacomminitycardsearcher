import { describe, expect, test } from 'bun:test';
import {
    autocompleteCards,
    MIN_SUGGEST_LENGTH,
    scryfallImage,
    scryfallPage
} from '@/lib/scryfall';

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
        // quotes in the name would end the query's own
        expect(
            new URL(scryfallPage('Henzie "Toolbox" Torre')).searchParams.get(
                'q'
            )
        ).toBe('!"Henzie Toolbox Torre"');
    });
});

describe('autocompleteCards', () => {
    const answering = (body: unknown, status = 200) => {
        const urls: string[] = [];
        const fake = (async (url: string) => (
            urls.push(url),
            Response.json(body, { status })
        )) as unknown as typeof fetch;
        return { urls, fake };
    };

    test("asks Scryfall's autocomplete from the browser, and gives its names", async () => {
        const { urls, fake } = answering({
            data: ['Sol Ring', 'Sol Talisman']
        });
        expect(await autocompleteCards(' sol ', undefined, fake)).toEqual([
            'Sol Ring',
            'Sol Talisman'
        ]);
        const url = new URL(urls[0]!);
        expect(url.origin + url.pathname).toBe(
            'https://api.scryfall.com/cards/autocomplete'
        );
        expect(url.searchParams.get('q')).toBe('sol');
    });

    test('text too short to narrow it down asks nothing', async () => {
        const { urls, fake } = answering({ data: ['x'] });
        expect(
            await autocompleteCards(
                'a'.repeat(MIN_SUGGEST_LENGTH - 1),
                undefined,
                fake
            )
        ).toEqual([]);
        expect(urls).toEqual([]);
    });

    test('an error status, a malformed answer or a failed request gives none', async () => {
        expect(
            await autocompleteCards('sol', undefined, answering({}, 429).fake)
        ).toEqual([]);
        expect(
            await autocompleteCards(
                'sol',
                undefined,
                answering({ data: 'x' }).fake
            )
        ).toEqual([]);
        expect(
            await autocompleteCards(
                'sol',
                undefined,
                answering({ data: ['Sol Ring', 5, null] }).fake
            )
        ).toEqual(['Sol Ring']);
        const failing = (async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        expect(await autocompleteCards('sol', undefined, failing)).toEqual([]);
    });

    test('a request that was abandoned throws, for the caller to drop', async () => {
        const controller = new AbortController();
        controller.abort();
        const aborted = (async () => {
            throw new DOMException('aborted', 'AbortError');
        }) as unknown as typeof fetch;
        await expect(
            autocompleteCards('sol', controller.signal, aborted)
        ).rejects.toThrow();
    });
});
