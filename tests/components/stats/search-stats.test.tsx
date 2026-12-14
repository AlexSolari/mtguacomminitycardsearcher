import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render, within } from '@testing-library/react';
import { SearchStats } from '@/components/stats/search-stats';
import type { CardStat, SearchStats as Stats } from '@/shared/stats';
import { fakeFetch, json } from '../../fake-fetch';
import { unzip } from '../../lib/unzip';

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

    test('a column header sorts the table, and pressing it again flips it', async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        const popular = within(
            await view
                .findByRole('heading', { name: 'Найпопулярніші карти' })
                .then((h) => h.closest('section')!)
        );
        const cards = () =>
            popular.getAllByRole('link').map((a) => a.textContent);
        expect(cards()).toEqual(['Sol Ring', 'Daze']);

        fireEvent.click(popular.getByRole('button', { name: 'Карта' }));
        expect(cards()).toEqual(['Daze', 'Sol Ring']);
        expect(
            popular
                .getByRole('columnheader', { name: 'Карта' })
                .getAttribute('aria-sort')
        ).toBe('ascending');

        fireEvent.click(popular.getByRole('button', { name: 'Карта' }));
        expect(cards()).toEqual(['Sol Ring', 'Daze']);
        expect(
            popular
                .getByRole('columnheader', { name: 'Карта' })
                .getAttribute('aria-sort')
        ).toBe('descending');
    });

    test('Excel downloads the table as sorted', async () => {
        const blobs: Blob[] = [];
        const names: string[] = [];
        const { createObjectURL, revokeObjectURL } = URL;
        const click = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = (b: Blob) => (blobs.push(b), 'blob:stats');
        URL.revokeObjectURL = () => {};
        HTMLAnchorElement.prototype.click = function () {
            names.push(this.download);
        };
        try {
            fetches.respond(() => json(STATS));
            const view = render(<SearchStats onError={() => false} />);
            const popular = within(
                await view
                    .findByRole('heading', { name: 'Найпопулярніші карти' })
                    .then((h) => h.closest('section')!)
            );
            fireEvent.click(popular.getByRole('button', { name: 'Карта' }));
            fireEvent.click(popular.getByRole('button', { name: 'Excel' }));

            expect(names).toHaveLength(1);
            expect(names[0]).toMatch(
                /^stats-popular-30d-\d{4}-\d{2}-\d{2}\.xlsx$/
            );
            expect(blobs[0]!.type).toBe(
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
            const sheet = unzip(
                new Uint8Array(await blobs[0]!.arrayBuffer())
            ).get('xl/worksheets/sheet1.xml')!;
            expect(
                [
                    ...sheet.matchAll(/<c r="A\d+"[^>]*><is><t[^>]*>([^<]*)/g)
                ].map((m) => m[1])
            ).toEqual(['Карта', 'Daze', 'Sol Ring']);
        } finally {
            Object.assign(URL, { createObjectURL, revokeObjectURL });
            HTMLAnchorElement.prototype.click = click;
        }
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
