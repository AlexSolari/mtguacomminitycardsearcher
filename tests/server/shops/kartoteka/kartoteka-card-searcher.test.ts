import { describe, expect, test } from 'bun:test';
import { KartotekaCardSearcher } from '@/server/shops/kartoteka/kartoteka-card-searcher';
import { fakeClient } from '../../fake-client';
import { html } from '../../parser-fixtures';
import { captureLogs } from '../../capture-logs';

captureLogs();

describe('KartotekaCardSearcher', () => {
    test('asks for the search page and parses it', async () => {
        const url = 'https://kartoteka.in.ua/ua/search/?q=Sol+Ring';
        const { client, requested } = fakeClient('https://kartoteka.in.ua', {
            [url]: await html('kartoteka-search.html')
        });
        const results = await new KartotekaCardSearcher(client).search(
            'Sol Ring'
        );
        expect(results.length).toBeGreaterThan(0);
        expect(requested()).toEqual([url]);
    });
});
