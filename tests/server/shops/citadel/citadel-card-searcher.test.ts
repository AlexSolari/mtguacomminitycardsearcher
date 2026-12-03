import { describe, expect, test } from 'bun:test';
import { CitadelCardSearcher } from '@/server/shops/citadel/citadel-card-searcher';
import { fakeClient } from '../../fake-client';
import { html } from '../../parser-fixtures';
import { captureLogs } from '../../capture-logs';

captureLogs();

describe('CitadelCardSearcher', () => {
    test('asks for the search page and parses it', async () => {
        const url = 'https://citadel.kyiv.ua/singles?q=Sol+Ring';
        const { client, requests } = fakeClient('https://citadel.kyiv.ua', {
            [url]: await html('citadel-search.html')
        });
        const signal = new AbortController().signal;
        const results = await new CitadelCardSearcher(client).search(
            'Sol Ring',
            signal
        );
        expect(results.length).toBeGreaterThan(0);
        expect(requests).toEqual([{ url, init: { signal } }]);
    });
});
