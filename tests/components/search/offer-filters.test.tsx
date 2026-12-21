import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OfferFilters } from '@/components/search/offer-filters';
import { ResultsPanel } from '@/components/search/results-panel';
import type { SearchEntry } from '@/hooks/use-card-search';
import { NO_FILTERS, type OfferFilters as Filters } from '@/lib/filters';
import type { ShopId } from '@/shared/shops';
import type { CardResult } from '@/shared/search-result';

useDom();

// The bar with its filters held in state, as the results panel holds them; `changes` records each change.
function renderBar({
    initial = NO_FILTERS,
    languages = [['EN', 3]] as [string, number][],
    shops = [
        ['gin', 2],
        ['carton', 1]
    ] as [ShopId, number][]
} = {}) {
    const changes: Filters[] = [];
    function Bar() {
        const [filters, setFilters] = useState(initial);
        return (
            <>
                <OfferFilters
                    filters={filters}
                    onChange={(next) => {
                        changes.push(next);
                        setFilters(next);
                    }}
                    languages={languages}
                    shops={shops}
                />
                <button type='button'>elsewhere</button>
            </>
        );
    }
    return { view: render(<Bar />), changes };
}

describe('OfferFilters', () => {
    test('the finish is one of three, and picking one sets it', () => {
        const { view, changes } = renderBar();
        const foil = view.getByRole('radio', { name: 'Foil' });
        expect(
            view
                .getByRole('radio', { name: 'Усі' })
                .getAttribute('aria-checked')
        ).toBe('true');
        fireEvent.click(foil);
        expect(changes).toEqual([{ ...NO_FILTERS, foil: 'foil' }]);
        expect(foil.getAttribute('aria-checked')).toBe('true');
    });

    test("on phones the finish is a menu: it names the finish picked, and 'any' reads as the filter's name", () => {
        const { view, changes } = renderBar();
        const menu = view.getByRole('combobox', { name: 'Фольга' });
        const button = menu.closest('label')!.querySelector(':scope > span')!;
        expect(button.textContent).toBe('Фольга');
        fireEvent.change(menu, { target: { value: 'nonfoil' } });
        expect(changes).toEqual([{ ...NO_FILTERS, foil: 'nonfoil' }]);
        expect(button.textContent).toBe('Non-foil');
        // the segments, shown on wider screens, follow it
        expect(
            view
                .getByRole('radio', { name: 'Non-foil' })
                .getAttribute('aria-checked')
        ).toBe('true');
    });

    test('a single language is no choice, so it has no menu', () => {
        const { view } = renderBar();
        expect(view.queryByRole('button', { name: /Мова/ })).toBeNull();
    });

    test('a hidden language stays in the menu after the results lose it, so it can be shown again', () => {
        const { view, changes } = renderBar({
            initial: { ...NO_FILTERS, hiddenLanguages: ['JA'] }
        });
        fireEvent.click(view.getByRole('button', { name: /Мова/ }));
        const ja = view.getByRole('checkbox', { name: /JA/ });
        expect(ja.getAttribute('aria-checked')).toBe('false');
        fireEvent.click(ja);
        expect(changes.at(-1)!.hiddenLanguages).toEqual([]);
    });

    test("the shops' menu opens on its first item, hides and shows shops, and counts what's shown", () => {
        const { view, changes } = renderBar();
        const button = view.getByRole('button', { name: /Магазини/ });
        expect(button.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(button);
        expect(button.getAttribute('aria-expanded')).toBe('true');

        const menu = view.getByRole('group', { name: 'Магазини' });
        const [gin, carton] = within(menu).getAllByRole('checkbox');
        expect(document.activeElement).toBe(gin!);
        expect(gin!.textContent).toBe('MTGin2');

        fireEvent.click(carton!);
        expect(changes.at(-1)!.hiddenShops).toEqual(['carton']);
        expect(carton!.getAttribute('aria-checked')).toBe('false');
        expect(button.textContent).toContain('1/2');

        // filtering offers a reset, which clears every filter
        fireEvent.click(view.getByRole('button', { name: 'Скинути' }));
        expect(changes.at(-1)).toEqual(NO_FILTERS);
        expect(view.queryByRole('button', { name: 'Скинути' })).toBeNull();
    });

    test('"show all" shows this menu\'s shops and leaves hidden what it doesn\'t list', () => {
        // the order plan's shop menu leaves out traders, whose hiding isn't its to undo
        const { view, changes } = renderBar({
            initial: { ...NO_FILTERS, hiddenShops: ['traders', 'gin'] }
        });
        fireEvent.click(view.getByRole('button', { name: /Магазини/ }));
        fireEvent.click(view.getByRole('button', { name: 'Показати всі' }));
        expect(changes.at(-1)!.hiddenShops).toEqual(['traders']);
    });

    test('Escape closes the menu and gives focus back to its button', async () => {
        const user = userEvent.setup({ document });
        const { view } = renderBar();
        const button = view.getByRole('button', { name: /Магазини/ });
        await user.click(button);
        expect(view.getByRole('group', { name: 'Магазини' })).toBeTruthy();
        await user.keyboard('{Escape}');
        expect(view.queryByRole('group', { name: 'Магазини' })).toBeNull();
        expect(document.activeElement).toBe(button);
    });

    test('a click outside, or tabbing out, closes the menu; a click inside does not', async () => {
        const user = userEvent.setup({ document });
        const { view } = renderBar();
        const button = view.getByRole('button', { name: /Магазини/ });

        await user.click(button);
        await user.click(view.getAllByRole('checkbox')[0]!);
        expect(view.queryByRole('group', { name: 'Магазини' })).not.toBeNull();
        await user.click(view.getByRole('button', { name: 'elsewhere' }));
        expect(view.queryByRole('group', { name: 'Магазини' })).toBeNull();

        await user.click(button);
        // focus starts on the first of the menu's buttons; one Tab per button leaves it
        const menu = view.getByRole('group', { name: 'Магазини' });
        const items = menu.querySelectorAll('button').length;
        for (let i = 1; i < items; i++) await user.tab();
        expect(view.queryByRole('group', { name: 'Магазини' })).not.toBeNull();
        await user.tab();
        expect(view.queryByRole('group', { name: 'Магазини' })).toBeNull();
    });
});

let n = 0;
const offer = (patch: Partial<CardResult>): CardResult => ({
    shop: 'gin',
    name: 'Sol Ring',
    url: `https://example.com/${++n}`,
    image: null,
    price: 100,
    ...patch
});
const entries: SearchEntry[] = [
    {
        card: 'Sol Ring',
        count: 1,
        result: {
            card: 'Sol Ring',
            errors: [],
            links: [
                offer({ price: 100 }),
                offer({ price: 300, foil: true }),
                offer({ price: 200, shop: 'carton' })
            ]
        }
    }
];

describe('ResultsPanel filters', () => {
    test('the filters hide offers in the sections, count them, and are remembered', () => {
        const view = render(
            <ResultsPanel
                entries={entries}
                view='grid'
                onViewChange={() => {}}
            />
        );
        expect(view.getByText('3 пропозиції')).toBeTruthy();

        fireEvent.click(view.getByRole('radio', { name: 'Foil' }));
        expect(view.getByText('1 пропозиція')).toBeTruthy();
        expect(view.getByText(/приховано 2/)).toBeTruthy();

        fireEvent.click(view.getByRole('radio', { name: 'Усі' }));
        fireEvent.click(view.getByRole('button', { name: /Магазини/ }));
        fireEvent.click(view.getByRole('checkbox', { name: /CartOn/ }));
        expect(view.getByText('2 пропозиції')).toBeTruthy();
        expect(view.getByText(/приховано 1/)).toBeTruthy();

        // a later search starts with them
        view.unmount();
        const again = render(
            <ResultsPanel
                entries={entries}
                view='grid'
                onViewChange={() => {}}
            />
        );
        expect(again.getByText(/приховано 1/)).toBeTruthy();
    });
});
