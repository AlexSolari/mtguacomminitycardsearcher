import { describe, expect, test } from 'bun:test';
import { PaytowinCardSearcher } from '@/server/shops/paytowin/paytowin-card-searcher';
import { fakeClient } from '../../fake-client';
import { html } from '../../parser-fixtures';
import { captureLogs } from '../../capture-logs';

captureLogs();

describe('PaytowinCardSearcher', () => {
    test('asks for the auctions and parses them', async () => {
        const url =
            'https://api.paytowin.club/auctions?q=Raucous+Theater&game=magic&limit=50';
        const { client, requested } = fakeClient('https://api.paytowin.club', {
            [url]: await html('paytowin-auctions.json')
        });
        const results = await new PaytowinCardSearcher(client).search(
            'Raucous Theater'
        );
        expect(results.length).toBeGreaterThan(0);
        expect(requested()).toEqual([url]);
    });
});
