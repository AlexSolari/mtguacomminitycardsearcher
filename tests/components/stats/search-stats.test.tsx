import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render, within } from '@testing-library/react';
import { SearchStats } from '@/components/stats/search-stats';
import type { CardStat, SearchStats as Stats } from '@/shared/stats';
import { fakeFetch, json } from '../../fake-fetch';

useDom();
const fetches = fakeFetch();

const stat = (card: string, s: Partial<CardStat> = {}): CardStat => ({
    card,
    searches: 1,
    clicks: 0,
    lastAt: Date.UTC(2026, 11, 13),
    shops: 0,
    traders: false,
    failed: false,
    minPrice: null,
    ...s
});

const STATS: Stats = {
    days: 30,
    searches: 12,
    cards: 5,
    clicks: 3,
    popular: [
        stat('Sol Ring', { searches: 7, clicks: 5, shops: 4, minPrice: 95 }),
        stat('Daze', { searches: 3, traders: true, failed: true })
    ],
    unstocked: [stat('Daze', { searches: 3, traders: true, failed: true })]
};

const table = (view: ReturnType<typeof render>, name: string) =>
    view.getByRole('heading', { name }).closest('section')!;

describe('SearchStats', () => {
    test('shows the totals, the most searched cards and the ones no shop had', async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків, 5 карт, 3 переходи/);
        expect(fetches.calls.map((c) => c.url)).toEqual([
            '/api/admin/stats?days=30'
        ]);

        const popular = within(table(view, 'Найпопулярніші карти'));
        const link = popular.getByRole('link', { name: 'Sol Ring' });
        expect(link.getAttribute('href')).toBe('/?q=Sol+Ring');
        expect(popular.getByText('в 4 магазинах, від 95 ₴')).toBeTruthy();
        const row = link.closest('tr')!;
        expect(
            [...row.querySelectorAll('td')]
                .slice(1, 3)
                .map((td) => td.textContent)
        ).toEqual(['7', '5']);
        expect(
            popular.getByRole('columnheader', { name: 'Переходи' })
        ).toBeTruthy();
        expect(
            popular.getByText(
                'немає в магазинах · є у гравців · не всі магазини відповіли'
            )
        ).toBeTruthy();

        const unstocked = within(
            table(view, 'Карти, яких немає в жодному магазині')
        );
        expect(
            unstocked.getAllByRole('link').map((a) => a.textContent)
        ).toEqual(['Daze']);
    });

    test('picking a period loads it', async () => {
        fetches.respond(() => json({ ...STATS, popular: [], unstocked: [] }));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText('Пошуків ще немає.');
        expect(view.getByText('Таких карт немає.')).toBeTruthy();
        fireEvent.click(view.getByRole('button', { name: '7 днів' }));
        expect(
            view.getByRole('button', { name: '7 днів', pressed: true })
        ).toBeTruthy();
        await view.findByText('Пошуків ще немає.');
        expect(fetches.calls.map((c) => c.url)).toEqual([
            '/api/admin/stats?days=30',
            '/api/admin/stats?days=7'
        ]);
    });

    test('a failed load says the server could not be reached, and tells onError', async () => {
        fetches.respond(() => new Response(null, { status: 500 }));
        const errors: unknown[] = [];
        const view = render(
            <SearchStats onError={(err) => errors.push(err) > 0} />
        );
        expect((await view.findByRole('alert')).textContent).toContain(
            'Не вдалося зв’язатися із сервером'
        );
        expect(errors).toHaveLength(1);
    });
});
