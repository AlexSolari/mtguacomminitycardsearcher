import { useDom } from '../../dom';
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { fireEvent, render } from '@testing-library/react';
import { ResultsPanel } from '@/components/search/results-panel';
import type { SearchEntry } from '@/hooks/use-card-search';
import type { SearchResult } from '@/shared/search-result';
import { fakeFetch } from '../../fake-fetch';

useDom();
fakeFetch();

const offer = {
    shop: 'gin' as const,
    name: 'Opt',
    url: 'https://example.com/opt',
    image: null,
    price: 10
};
const entry = (card: string, over: Partial<SearchResult>): SearchEntry => ({
    card,
    count: 1,
    result: { card, links: [], errors: [], ...over }
});
const down = { shop: 'carton' as const, message: 'HTTP 503' };
const ponder = entry('Ponder', {
    links: [{ ...offer, name: 'Ponder', url: 'https://example.com/ponder' }]
});
const opt = entry('Opt', { links: [offer], errors: [down] });
const daze = entry('Daze', { errors: [{ message: 'connection closed' }] });

const onRetry = mock((_: SearchEntry[], __: number[]) => {});
beforeEach(() => void onRetry.mockClear());
const panel = (entries: SearchEntry[]) => (
    <ResultsPanel
        entries={entries}
        view='grid'
        onViewChange={() => {}}
        onRetry={onRetry}
    />
);
const button = (view: ReturnType<typeof render>) =>
    view.queryByRole('button', { name: 'Спробувати ще раз' });

describe('ResultsPanel retry', () => {
    test('the summary says what failed, and searches only those cards again', () => {
        const entries = [ponder, opt, daze];
        const view = render(panel(entries));
        expect(view.getByText('CartOn · 1 карта')).toBeTruthy();
        // a failed request isn't "none in stock"
        expect(view.getByText('connection closed · 1 карта')).toBeTruthy();
        expect(view.getByRole('status').textContent).toBe(
            'Пошук завершено. Знайдено 2 із 3. Не все вдалося перевірити.'
        );

        fireEvent.click(button(view)!);
        expect(onRetry.mock.calls).toEqual([[entries, [1, 2]]]);
        // the button goes away, so the keyboard moves to the results
        const results = view.getByRole('group', { name: 'Результати пошуку' });
        expect(document.activeElement === results).toBe(true);
    });

    test('there is no button while cards are still searched, nor when nothing failed', () => {
        const view = render(
            panel([opt, { card: 'Daze', count: 1, result: null }])
        );
        expect(view.getByText('CartOn · 1 карта')).toBeTruthy();
        expect(button(view) === null).toBe(true);

        view.rerender(panel([ponder]));
        expect(button(view) === null).toBe(true);
        expect(view.getByRole('status').textContent).toBe(
            'Пошук завершено. Знайдено 1 із 1.'
        );
    });

    test('a hidden shop isn’t asked again', () => {
        localStorage.setItem(
            'searcher:filters',
            JSON.stringify({ hiddenShops: ['carton'] })
        );
        const view = render(panel([ponder, opt]));
        expect(button(view) === null).toBe(true);
        view.rerender(panel([ponder, opt, daze]));
        fireEvent.click(button(view)!);
        expect(onRetry.mock.calls[0]![1]).toEqual([2]);
    });

    test('the order plan has the button too', () => {
        history.replaceState(null, '', '/?q=Opt#plan');
        const view = render(panel([ponder, opt]));
        fireEvent.click(button(view)!);
        expect(onRetry.mock.calls[0]![1]).toEqual([1]);
    });
});
