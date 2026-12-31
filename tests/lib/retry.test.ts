import { describe, expect, test } from 'bun:test';
import { cutShort, hasFailed, startRetry, withEarlier } from '@/lib/retry';
import type { CardResult, SearchResult } from '@/shared/search-result';
import { SHOP_IDS, type ShopId } from '@/shared/shops';

const offer = (shop: ShopId, price = 10): CardResult => ({
    shop,
    name: 'Opt',
    url: `https://example.com/${shop}/${price}`,
    image: null,
    price
});
const result = (over: Partial<SearchResult> = {}): SearchResult => ({
    card: 'Opt',
    links: [],
    errors: [],
    ...over
});
const down = (shop: ShopId) => ({ shop, message: 'HTTP 503' });

describe('hasFailed', () => {
    test('only a finished card with an error can be retried', () => {
        expect(hasFailed(result({ errors: [down('gin')] }))).toBe(true);
        expect(hasFailed(result({ errors: [{ message: 'HTTP 500' }] }))).toBe(
            true
        );
        expect(hasFailed(result())).toBe(false);
        expect(hasFailed(null)).toBe(false);
        expect(
            hasFailed(result({ errors: [down('gin')], pending: ['carton'] }))
        ).toBe(false);
    });
});

describe('startRetry', () => {
    test('the failed shops are searching again, and the offers stay', () => {
        const earlier = result({
            links: [offer('gin')],
            errors: [down('carton'), down('nerdik')]
        });
        expect(startRetry(earlier)).toEqual(
            result({ links: [offer('gin')], pending: ['carton', 'nerdik'] })
        );
        // results are never changed in place: splitMatches caches by object
        expect(earlier.errors).toHaveLength(2);
    });

    test('after a failed request any shop may be missing; with no offers the card starts over', () => {
        const errors = [{ message: 'connection closed' }];
        expect(
            startRetry(result({ links: [offer('gin')], errors }))?.pending
        ).toEqual(SHOP_IDS);
        expect(startRetry(result({ errors }))).toBeNull();
    });
});

describe('withEarlier', () => {
    const earlier = result({ links: [offer('gin', 10), offer('carton', 20)] });

    test('a shop’s new answer replaces its offers; until then, or if it fails, the earlier ones stay', () => {
        expect(
            withEarlier(
                result({ links: [offer('gin', 15)], pending: ['carton'] }),
                earlier
            ).links
        ).toEqual([offer('gin', 15), offer('carton', 20)]);
        expect(
            withEarlier(result({ errors: [down('carton')] }), earlier).links
        ).toEqual([offer('carton', 20)]);
        // both answered and have none now
        expect(withEarlier(result(), earlier).links).toEqual([]);
    });

    test('a first search’s answer is left as it is', () => {
        const update = result({ pending: ['gin'] });
        expect(withEarlier(update, null)).toBe(update);
    });
});

describe('cutShort', () => {
    const earlier = result({
        card: 'Opt',
        typed: 'opt',
        links: [offer('gin')],
        errors: [down('carton'), down('nerdik'), { message: 'HTTP 500' }]
    });

    test('a retry refused at once keeps the offers and the shops’ failures, with the new reason', () => {
        const r = cutShort('opt', null, earlier, 'HTTP 429');
        expect(r.card).toBe('Opt');
        expect(r.typed).toBe('opt');
        expect(r.links).toEqual([offer('gin')]);
        expect(r.errors).toEqual([
            down('carton'),
            down('nerdik'),
            { message: 'HTTP 429' }
        ]);
    });

    test('a shop that answered before the retry broke off is no longer failed', () => {
        const last = result({
            links: [offer('carton'), offer('gin')],
            pending: ['nerdik']
        });
        const r = cutShort('opt', last, earlier, 'connection closed');
        expect(r.links).toEqual(last.links);
        expect(r.errors).toEqual([
            down('nerdik'),
            { message: 'connection closed' }
        ]);
        expect(r.pending).toBeUndefined();
    });
});
