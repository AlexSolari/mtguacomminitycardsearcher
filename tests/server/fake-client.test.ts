import { expect, test } from 'bun:test';
import { fakeApiClient } from './fake-client';

test('a method the fake was not given fails loudly', () => {
    const client = fakeApiClient('https://shop.example', {
        fetchJson: async () => ({})
    });
    expect(() => client.fetchHtml('https://shop.example/')).toThrow(
        'unexpected fetchHtml on https://shop.example'
    );
    expect(client.url('/a')).toBe('https://shop.example/a');
});
