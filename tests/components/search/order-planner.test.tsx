import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { render } from '@testing-library/react';
import { OrderPlanner } from '@/components/search/order-planner';
import { NO_FILTERS, type OfferFilters } from '@/lib/filters';
import type { SearchError, SearchResult } from '@/shared/search-result';

useDom();

const entry = (
    card: string,
    errors: SearchError[],
    links: SearchResult['links'] = []
) => ({ card, count: 1, result: { card, links, errors } });
const plan = (
    entries: ReturnType<typeof entry>[],
    filters: OfferFilters = NO_FILTERS
) =>
    render(
        <OrderPlanner
            entries={entries}
            filters={filters}
            onFiltersChange={() => {}}
            viewToggle={null}
        />
    );
// the row a label starts, with its chips
const row = (view: ReturnType<typeof render>, label: string) =>
    view.queryByText(label)?.parentElement?.textContent;
const SHOPS = 'Пошук не вдався в магазинах:';
const SEARCH = 'Не вдалося виконати пошук:';

const offer = {
    shop: 'gin' as const,
    name: 'Opt',
    url: 'https://example.com/opt',
    image: null,
    price: 10
};

describe('OrderPlanner', () => {
    test('says which shops weren’t checked, and for how many cards', () => {
        const view = plan([
            entry('Opt', [{ shop: 'carton', message: 'HTTP 503' }], [offer]),
            entry('Daze', [
                { shop: 'carton', message: 'HTTP 503' },
                { shop: 'nerdik', message: 'HTTP 500' }
            ])
        ]);
        expect(row(view, SHOPS)).toBe(
            `${SHOPS}CartOn · 2 картиNerdik · 1 карта`
        );
        expect(view.getByText('Бракує в цих магазинах:')).toBeTruthy();
        expect(row(view, SEARCH)).toBeUndefined();
    });

    test('a shop the user hid isn’t the plan’s, so its failure isn’t mentioned', () => {
        const entries = [
            entry('Opt', [{ shop: 'carton', message: 'HTTP 503' }], [offer])
        ];
        const view = plan(entries, {
            ...NO_FILTERS,
            hiddenShops: ['carton']
        });
        expect(row(view, SHOPS)).toBeUndefined();
    });

    test('says when the search itself failed, with why', () => {
        const view = plan([
            entry('Opt', [{ message: 'connection closed' }]),
            entry('Daze', [{ message: 'connection closed' }])
        ]);
        expect(row(view, SEARCH)).toBe(`${SEARCH}connection closed · 2 карти`);
        expect(row(view, SHOPS)).toBeUndefined();
    });

    test('with every shop checked there’s no warning', () => {
        const view = plan([entry('Opt', [], [offer]), entry('Daze', [])]);
        expect(row(view, SHOPS)).toBeUndefined();
        expect(row(view, SEARCH)).toBeUndefined();
    });
});
