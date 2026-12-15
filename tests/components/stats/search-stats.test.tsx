import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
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
    trending: [
        stat('Daze', { searches: 3, previous: 0 }),
        stat('Sol Ring', { searches: 7, previous: 2 })
    ],
    previous: { from: Date.UTC(2026, 9, 15), complete: true },
    unstocked: [stat('Daze', { searches: 3, traders: true, failed: true })],
    daily: [
        { day: '2026-12-12', searches: 4, clicks: 1 },
        { day: '2026-12-13', searches: 7, clicks: 2 },
        { day: '2026-12-14', searches: 1, clicks: 0 }
    ],
    counts: { popular: 2, trending: 2, unstocked: 1 }
};

const table = (view: ReturnType<typeof render>, name: string) =>
    view.getByRole('heading', { name }).closest('section')!;

// Catches the downloads the page starts, until `restore`
function captureDownloads() {
    const blobs: Blob[] = [];
    const names: string[] = [];
    const { createObjectURL, revokeObjectURL } = URL;
    const click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b: Blob) => (blobs.push(b), 'blob:stats');
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function () {
        names.push(this.download);
    };
    return {
        blobs,
        names,
        restore() {
            Object.assign(URL, { createObjectURL, revokeObjectURL });
            HTMLAnchorElement.prototype.click = click;
        }
    };
}

// The card column of a downloaded sheet, its header first
async function sheetCards(blob: Blob) {
    const sheet = unzip(new Uint8Array(await blob.arrayBuffer())).get(
        'xl/worksheets/sheet1.xml'
    )!;
    return [...sheet.matchAll(/<c r="A\d+"[^>]*><is><t[^>]*>([^<]*)/g)].map(
        (m) => m[1]
    );
}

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

    test('charts the searches and clicks per day; the arrow keys read out a day, and a table lists them all', async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        const searches = await view.findByRole('img', { name: /^Пошуки:/ });
        expect(searches.getAttribute('aria-label')).toContain(
            'найбільше 7 пошуків'
        );
        const clicks = view.getByRole('img', {
            name: /^Переходи до магазинів:/
        });
        expect(view.queryByRole('status')).toBeNull();

        // focus starts on today, the last day
        fireEvent.focus(searches);
        expect(view.getByRole('status').textContent).toBe('1 пошуксьогодні');
        fireEvent.keyDown(searches, { key: 'ArrowLeft' });
        expect(view.getByRole('status').textContent).toMatch(/^7 пошуків13/);
        fireEvent.keyDown(searches, { key: 'Home' });
        fireEvent.keyDown(searches, { key: 'ArrowLeft' });
        expect(view.getByRole('status').textContent).toMatch(/^4 пошуки12/);
        fireEvent.keyDown(searches, { key: 'End' });
        fireEvent.keyDown(searches, { key: 'ArrowRight' });
        fireEvent.keyDown(searches, { key: 'Tab' });
        expect(view.getByRole('status').textContent).toBe('1 пошуксьогодні');
        fireEvent.blur(searches);
        expect(view.queryByRole('status')).toBeNull();

        // the pointer snaps to the nearest day; happy-dom lays nothing out, so give the plot a width
        clicks.getBoundingClientRect = () =>
            ({ left: 0, width: 200 }) as DOMRect;
        fireEvent.pointerMove(clicks, { clientX: 90 });
        expect(view.getByRole('status').textContent).toMatch(/^2 переходи13/);
        fireEvent.pointerLeave(clicks);
        expect(view.queryByRole('status')).toBeNull();

        const days = within(
            view.getByText('Таблиця за днями').closest('details')!
        );
        expect(
            days
                .getAllByRole('row')
                .slice(1)
                .map((r) =>
                    [...r.querySelectorAll('td')]
                        .slice(1)
                        .map((td) => td.textContent)
                        .join('/')
                )
        ).toEqual(['1/0', '7/2', '4/1']);
    });

    test('trending cards show what they gained over the period before, and sort by it', async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків/);
        const trending = within(table(view, 'Набирають популярності'));
        expect(
            trending.getByText(
                'Порівняно з попередніми 30 днями; щонайменше 2 пошуки зараз.'
            )
        ).toBeTruthy();
        const cells = () =>
            trending
                .getAllByRole('row')
                .slice(1)
                .map((r) =>
                    [...r.querySelectorAll('td')]
                        .slice(0, 3)
                        .map((td) => td.textContent)
                        .join('|')
                );
        expect(cells()).toEqual(['Daze|3|нова', 'Sol Ring|7|+5 з 2']);
        fireEvent.click(trending.getByRole('button', { name: 'Зміна' }));
        expect(cells()).toEqual(['Sol Ring|7|+5 з 2', 'Daze|3|нова']);
        // the other tables have no change column
        expect(
            within(table(view, 'Найпопулярніші карти')).queryByRole(
                'columnheader',
                { name: 'Зміна' }
            )
        ).toBeNull();
    });

    test('trending warns when the period before is only partly saved, and says when there is nothing to compare with', async () => {
        fetches.respond(() =>
            json({
                ...STATS,
                previous: { from: Date.UTC(2026, 11, 1, 12), complete: false }
            })
        );
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/попередній період неповний/);
        expect(
            view.getByText(/Пошуки зберігаються з 1 груд\. 2026/)
        ).toBeTruthy();

        fetches.respond(() =>
            json({ ...STATS, days: 7, trending: [], previous: null })
        );
        fireEvent.click(view.getByRole('button', { name: '7 днів' }));
        await view.findByText(
            'Порівнювати ні з чим: пошуків за попередній тиждень не збережено.'
        );
        expect(view.queryByText(/Порівняно з/)).toBeNull();

        fetches.respond(() => json({ ...STATS, trending: [] }));
        fireEvent.click(view.getByRole('button', { name: '30 днів' }));
        await view.findByText('Жодна карта не набирає популярності.');
    });

    test('no days, as from a server before the charts, is no chart', async () => {
        fetches.respond(() => json({ ...STATS, daily: undefined }));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків/);
        expect(view.queryByText('Активність за днями')).toBeNull();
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
        const downloads = captureDownloads();
        try {
            fetches.respond(() => json(STATS));
            const view = render(<SearchStats onError={() => false} />);
            const popular = within(
                await view
                    .findByRole('heading', { name: 'Найпопулярніші карти' })
                    .then((h) => h.closest('section')!)
            );
            // the table holds every card: no top, and no request for the rest
            expect(popular.queryByText(/^Топ/)).toBeNull();
            fireEvent.click(popular.getByRole('button', { name: 'Карта' }));
            fireEvent.click(popular.getByRole('button', { name: 'Excel' }));

            expect(downloads.names).toHaveLength(1);
            expect(downloads.names[0]).toMatch(
                /^stats-popular-30d-\d{4}-\d{2}-\d{2}\.xlsx$/
            );
            expect(downloads.blobs[0]!.type).toBe(
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
            expect(await sheetCards(downloads.blobs[0]!)).toEqual([
                'Карта',
                'Daze',
                'Sol Ring'
            ]);
            expect(fetches.calls).toHaveLength(1);
        } finally {
            downloads.restore();
        }
    });

    test('a cut table says it is the top; its Excel loads every row and sorts them as shown', async () => {
        const downloads = captureDownloads();
        try {
            const all = [
                ...STATS.popular,
                stat('Opt', { searches: 1 }),
                stat('Brainstorm', { searches: 1 })
            ];
            let full = true;
            fetches.respond(({ url }) =>
                url.startsWith('/api/admin/stats/')
                    ? full
                        ? json({ rows: all })
                        : new Response(null, { status: 500 })
                    : json({
                          ...STATS,
                          counts: { popular: 4, trending: 2, unstocked: 1 }
                      })
            );
            const errors: unknown[] = [];
            const view = render(
                <SearchStats onError={(err) => errors.push(err) > 0} />
            );
            await view.findByText(/12 пошуків/);
            const popular = within(table(view, 'Найпопулярніші карти'));
            expect(popular.getByText('Топ 2 з 4')).toBeTruthy();
            // the tables shown in full say nothing
            expect(
                within(table(view, 'Набирають популярності')).queryByText(
                    /^Топ/
                )
            ).toBeNull();

            fireEvent.click(popular.getByRole('button', { name: 'Карта' }));
            fireEvent.click(
                popular.getByRole('button', { name: 'Excel, усі 4' })
            );
            await waitFor(() => expect(downloads.blobs).toHaveLength(1));
            expect(fetches.calls.at(-1)!.url).toBe(
                '/api/admin/stats/popular?days=30'
            );
            expect(await sheetCards(downloads.blobs[0]!)).toEqual([
                'Карта',
                'Brainstorm',
                'Daze',
                'Opt',
                'Sol Ring'
            ]);

            // a failed load downloads nothing, says so and tells onError
            full = false;
            fireEvent.click(
                popular.getByRole('button', { name: 'Excel, усі 4' })
            );
            expect((await popular.findByRole('alert')).textContent).toContain(
                'Не вдалося зв’язатися із сервером'
            );
            expect(downloads.blobs).toHaveLength(1);
            expect(errors).toHaveLength(1);
        } finally {
            downloads.restore();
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
