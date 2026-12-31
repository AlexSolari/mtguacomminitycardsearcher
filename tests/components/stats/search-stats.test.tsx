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
    // a figure per day of `daily`; Opt made a day's top by clicks only
    trend: [
        {
            card: 'Sol Ring',
            searches: [2, 4, 1],
            clicks: [1, 0, 0],
            top: ['searches', 'clicks']
        },
        {
            card: 'Daze',
            searches: [1, 2, 0],
            clicks: [0, 1, 3],
            top: ['searches', 'clicks']
        },
        { card: 'Opt', searches: [0, 0, 0], clicks: [0, 0, 1], top: ['clicks'] }
    ],
    unstocked: [stat('Daze', { searches: 3, traders: true, failed: true })],
    daily: [
        { day: '2026-12-12', searches: 4, clicks: 1 },
        { day: '2026-12-13', searches: 7, clicks: 2 },
        { day: '2026-12-14', searches: 1, clicks: 0 }
    ],
    counts: { popular: 2, unstocked: 1 }
};

const table = (view: ReturnType<typeof render>, name: string) =>
    view.getByRole('heading', { name }).closest('section')!;

// The cards a table lists, by their links to a search (each also has one to Scryfall)
const cardNames = (scope: { getAllByRole: (role: 'link') => HTMLElement[] }) =>
    scope
        .getAllByRole('link')
        .filter((a) => a.getAttribute('href')!.startsWith('/'))
        .map((a) => a.textContent);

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
        expect(fetches.calls.map((c) => c.url)).toEqual(['/api/stats?days=30']);

        const popular = within(table(view, 'Найпопулярніші карти'));
        const link = popular.getByRole('link', { name: 'Sol Ring' });
        // marked, so opening it isn't counted as a search
        expect(link.getAttribute('href')).toBe('/?q=Sol+Ring&from=stats');
        expect(
            popular
                .getByRole('link', { name: 'Sol Ring на Scryfall' })
                .getAttribute('href')
        ).toBe('https://scryfall.com/search?q=%21%22Sol+Ring%22');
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
        expect(cardNames(unstocked)).toEqual(['Daze']);
    });

    test('charts the searches and clicks per day; the arrow keys read out a day, and a table lists them all', async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        const searches = await view.findByRole('slider', { name: /^Пошуки:/ });
        expect(searches.getAttribute('aria-label')).toContain(
            'найбільше 7 пошуків'
        );
        const clicks = view.getByRole('slider', {
            name: /^Переходи до магазинів:/
        });
        expect(view.queryByRole('tooltip')).toBeNull();

        // focus starts on today, the last day
        fireEvent.focus(searches);
        expect(view.getByRole('tooltip').textContent).toBe('1 пошуксьогодні');
        expect(searches.getAttribute('aria-valuetext')).toBe(
            'сьогодні: 1 пошук'
        );
        fireEvent.keyDown(searches, { key: 'ArrowLeft' });
        expect(view.getByRole('tooltip').textContent).toMatch(/^7 пошуків13/);
        // what a screen reader says at each key
        expect(searches.getAttribute('aria-valuetext')).toMatch(
            /^13 груд\..*: 7 пошуків$/
        );
        expect(searches.getAttribute('aria-valuenow')).toBe('1');
        expect(searches.getAttribute('aria-valuemax')).toBe('2');
        fireEvent.keyDown(searches, { key: 'Home' });
        fireEvent.keyDown(searches, { key: 'ArrowLeft' });
        expect(view.getByRole('tooltip').textContent).toMatch(/^4 пошуки12/);
        fireEvent.keyDown(searches, { key: 'End' });
        fireEvent.keyDown(searches, { key: 'ArrowRight' });
        fireEvent.keyDown(searches, { key: 'Tab' });
        expect(view.getByRole('tooltip').textContent).toBe('1 пошуксьогодні');
        fireEvent.blur(searches);
        expect(view.queryByRole('tooltip')).toBeNull();

        // the pointer snaps to the nearest day; happy-dom lays nothing out, so give the plot a width
        clicks.getBoundingClientRect = () =>
            ({ left: 0, width: 200 }) as DOMRect;
        fireEvent.pointerMove(clicks, { clientX: 90 });
        expect(view.getByRole('tooltip').textContent).toMatch(/^2 переходи13/);
        fireEvent.pointerLeave(clicks);
        expect(view.queryByRole('tooltip')).toBeNull();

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

    test.each([
        ['a daily chart', /^Пошуки:/],
        ['the top cards’ chart', /^Топ-10/]
    ])(
        '%s: a touched day stays until a tap elsewhere or a scroll',
        async (_, name) => {
            fetches.respond(() => json(STATS));
            const view = render(<SearchStats onError={() => false} />);
            const plot = await view.findByRole('slider', { name });
            plot.getBoundingClientRect = () =>
                ({ left: 0, width: 200 }) as DOMRect;
            const shown = () => view.queryByRole('tooltip')?.textContent;
            const touch = { clientX: 90, pointerType: 'touch' };

            // a tap: the finger lifts, and then the plot gets the focus, which alone would show today
            for (let tap = 0; tap < 2; tap++) {
                fireEvent.pointerDown(plot, touch);
                fireEvent.pointerLeave(plot, touch);
                if (tap === 0) fireEvent.focus(plot);
                expect(shown()).toContain('13 груд.');
            }
            fireEvent.pointerDown(document.body, touch);
            expect(shown()).toBeUndefined();

            // a swipe the browser takes, to scroll the page
            fireEvent.pointerDown(plot, touch);
            expect(shown()).toContain('13 груд.');
            fireEvent.pointerCancel(plot, touch);
            expect(shown()).toBeUndefined();
        }
    );

    test("each day's top cards' searches per day: a line each, one picked in the legend, a crosshair over the day's top", async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків/);
        const trend = within(table(view, 'Топ-10 карт за днями'));
        const plot = trend.getByRole('slider');
        const legend = (card: RegExp) =>
            trend.getByRole('button', { name: card });

        // the most searched card is picked at first
        expect(plot.getAttribute('aria-label')).toContain(
            'Виділено Sol Ring: 7 пошуків'
        );
        expect(legend(/^Sol Ring/).getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(legend(/^Daze/));
        expect(legend(/^Daze/).getAttribute('aria-pressed')).toBe('true');
        expect(plot.getAttribute('aria-label')).toContain(
            'Виділено Daze: 3 пошуки'
        );
        // pointing at a card shows it until the pointer leaves the legend
        fireEvent.pointerEnter(legend(/^Sol Ring/));
        expect(plot.getAttribute('aria-label')).toContain('Виділено Sol Ring');
        fireEvent.pointerLeave(
            trend.getByRole('group', { name: 'Виділити карту' })
        );
        expect(plot.getAttribute('aria-label')).toContain('Виділено Daze');
        fireEvent.focus(legend(/^Sol Ring/));
        expect(plot.getAttribute('aria-label')).toContain('Виділено Sol Ring');
        fireEvent.blur(legend(/^Sol Ring/));

        // the crosshair lists the day's top cards, most searched first, then the picked card if it isn't among them
        // (Daze, with none today); ↑/↓ pick another card
        fireEvent.focus(plot);
        expect(view.getByRole('tooltip').textContent).toBe(
            'сьогодні1Sol Ring0Daze'
        );
        fireEvent.keyDown(plot, { key: 'ArrowLeft' });
        expect(view.getByRole('tooltip').textContent).toMatch(
            /^13.*4Sol Ring2Daze$/
        );
        fireEvent.keyDown(plot, { key: 'Home' });
        expect(view.getByRole('tooltip').textContent).toMatch(
            /^12.*2Sol Ring1Daze$/
        );
        // what a screen reader says: the day, the picked card's figure and the day's top
        expect(plot.getAttribute('aria-valuetext')).toMatch(
            /^12 груд\..*: Daze, 1 пошук\. Топ дня: Sol Ring 2, Daze 1$/
        );
        fireEvent.keyDown(plot, { key: 'ArrowDown' });
        expect(legend(/^Sol Ring/).getAttribute('aria-pressed')).toBe('true');
        expect(plot.getAttribute('aria-valuetext')).toMatch(
            /: Sol Ring, 2 пошуки\. Топ дня/
        );
        fireEvent.keyDown(plot, { key: 'ArrowUp' });
        expect(legend(/^Daze/).getAttribute('aria-pressed')).toBe('true');
        fireEvent.keyDown(plot, { key: 'End' });
        fireEvent.keyDown(plot, { key: 'Tab' });
        expect(view.getByRole('tooltip').textContent).toMatch(/^сьогодні/);
        fireEvent.blur(plot);
        expect(view.queryByRole('tooltip')).toBeNull();

        // the pointer snaps to the nearest day; happy-dom lays nothing out, so give the plot a width
        plot.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
        fireEvent.pointerMove(plot, { clientX: 90 });
        expect(view.getByRole('tooltip').textContent).toMatch(/^13/);
        fireEvent.pointerLeave(plot);
        expect(view.queryByRole('tooltip')).toBeNull();

        // no table: the Excel has the figures
        expect(trend.queryByRole('table')).toBeNull();
    });

    test("the lines switch between each day's top cards by searches and by clicks; the Excel follows", async () => {
        const downloads = captureDownloads();
        try {
            fetches.respond(() => json(STATS));
            const view = render(<SearchStats onError={() => false} />);
            await view.findByText(/12 пошуків/);
            const trend = within(table(view, 'Топ-10 карт за днями'));
            const plot = trend.getByRole('slider');
            const measure = (name: string) =>
                within(
                    trend.getByRole('group', { name: 'Що показати' })
                ).getByRole('button', { name });
            expect(measure('Пошуки').getAttribute('aria-pressed')).toBe('true');
            expect(plot.getAttribute('aria-label')).toMatch(
                /^Топ-10 карт кожного дня, 2 карти, пошуки,/
            );
            expect(trend.queryByRole('button', { name: /^Opt/ })).toBeNull();

            fireEvent.click(measure('Переходи'));
            expect(measure('Переходи').getAttribute('aria-pressed')).toBe(
                'true'
            );
            // the cards in some day's top by clicks, the most clicked first and picked
            expect(plot.getAttribute('aria-label')).toMatch(
                /^Топ-10 карт кожного дня, 3 карти, переходи до магазинів,.*Виділено Daze: 4 переходи\.$/
            );
            expect(
                trend.getByRole('group', { name: 'Виділити карту' }).textContent
            ).toBe('Daze4Sol Ring1Opt1');
            fireEvent.focus(plot);
            expect(view.getByRole('tooltip').textContent).toBe(
                'сьогодні3Daze1Opt'
            );
            fireEvent.blur(plot);
            // a picked card out of the day's top follows it in the tooltip
            fireEvent.click(trend.getByRole('button', { name: /^Sol Ring/ }));
            fireEvent.focus(plot);
            expect(view.getByRole('tooltip').textContent).toBe(
                'сьогодні3Daze1Opt0Sol Ring'
            );
            fireEvent.blur(plot);
            // the picked card stays picked by name across the toggle
            fireEvent.click(measure('Пошуки'));
            expect(
                trend
                    .getByRole('button', { name: /^Sol Ring/ })
                    .getAttribute('aria-pressed')
            ).toBe('true');
            fireEvent.click(measure('Переходи'));

            fireEvent.click(trend.getByRole('button', { name: 'Excel' }));
            expect(downloads.names[0]).toMatch(/^stats-trend-clicks-30d-/);
        } finally {
            downloads.restore();
        }
    });

    test("the top cards' Excel has a row per day; with no searches there is no chart and nothing to download", async () => {
        const downloads = captureDownloads();
        try {
            fetches.respond(() => json(STATS));
            const view = render(<SearchStats onError={() => false} />);
            await view.findByText(/12 пошуків/);
            const trend = within(table(view, 'Топ-10 карт за днями'));
            fireEvent.click(trend.getByRole('button', { name: 'Excel' }));
            expect(downloads.names[0]).toMatch(
                /^stats-trend-searches-30d-\d{4}-\d{2}-\d{2}\.xlsx$/
            );
            expect(await sheetCards(downloads.blobs[0]!)).toEqual([
                'День',
                '2026-12-12',
                '2026-12-13',
                '2026-12-14'
            ]);
            expect(fetches.calls).toHaveLength(1);
        } finally {
            downloads.restore();
        }

        fetches.respond(() => json({ ...STATS, trend: [] }));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText('Немає пошуків за цей період.');
        const trend = within(
            view
                .getAllByRole('heading', { name: 'Топ-10 карт за днями' })
                .at(-1)!
                .closest('section')!
        );
        expect(trend.queryByRole('button', { name: 'Excel' })).toBeNull();
        expect(trend.queryByRole('slider')).toBeNull();
    });

    test('a period without clicks has no lines of clicks, and nothing to download', async () => {
        fetches.respond(() =>
            json({
                ...STATS,
                trend: STATS.trend
                    .filter((t) => t.top.includes('searches'))
                    .map((t) => ({ ...t, top: ['searches'] }))
            })
        );
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків/);
        const trend = within(table(view, 'Топ-10 карт за днями'));
        fireEvent.click(trend.getByRole('button', { name: 'Переходи' }));
        expect(trend.getByText('Немає переходів за цей період.')).toBeTruthy();
        expect(trend.queryByRole('slider')).toBeNull();
        expect(trend.queryByRole('button', { name: 'Excel' })).toBeNull();
        fireEvent.click(trend.getByRole('button', { name: 'Пошуки' }));
        expect(trend.getByRole('slider')).toBeTruthy();
    });

    test('the legend shows the 20 most searched cards until asked for the rest; picking a later one opens it', async () => {
        const cards = Array.from({ length: 25 }, (_, i) => `Card ${i + 1}`);
        fetches.respond(() =>
            json({
                ...STATS,
                trend: cards.map((card, i) => ({
                    card,
                    searches: [0, 0, 25 - i],
                    clicks: [0, 0, 0],
                    top: ['searches']
                }))
            })
        );
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків/);
        const trend = within(table(view, 'Топ-10 карт за днями'));
        const group = within(
            trend.getByRole('group', { name: 'Виділити карту' })
        );
        const chips = () =>
            group
                .getAllByRole('button')
                .filter((b) => b.hasAttribute('aria-pressed')).length;
        expect(chips()).toBe(20);
        fireEvent.click(group.getByRole('button', { name: 'Ще 5 карт' }));
        expect(chips()).toBe(25);
        fireEvent.click(group.getByRole('button', { name: 'Згорнути' }));
        expect(chips()).toBe(20);

        // ↑ from the first card picks the last, and shows it
        const plot = trend.getByRole('slider');
        fireEvent.keyDown(plot, { key: 'ArrowUp' });
        expect(chips()).toBe(25);
        expect(
            group
                .getByRole('button', { name: /^Card 25/ })
                .getAttribute('aria-pressed')
        ).toBe('true');
        // the tooltip has the day's top 10 only, and the picked card after them
        fireEvent.focus(plot);
        const rows = view.getByRole('tooltip').children;
        expect(rows).toHaveLength(12);
        expect(rows[10]!.textContent).toBe('16Card 10');
        expect(rows[11]!.textContent).toBe('1Card 25');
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
        const cards = () => cardNames(popular);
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
                url.startsWith('/api/stats/')
                    ? full
                        ? json({ rows: all })
                        : new Response(null, { status: 500 })
                    : json({
                          ...STATS,
                          counts: { popular: 4, unstocked: 1 }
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
                within(
                    table(view, 'Карти, яких немає в жодному магазині')
                ).queryByText(/^Топ/)
            ).toBeNull();

            fireEvent.click(popular.getByRole('button', { name: 'Карта' }));
            fireEvent.click(
                popular.getByRole('button', { name: 'Excel, усі 4' })
            );
            await waitFor(() => expect(downloads.blobs).toHaveLength(1));
            expect(fetches.calls.at(-1)!.url).toBe(
                '/api/stats/popular?days=30'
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

    test("a table's title folds it to the title, the count and the download, and it stays folded for another period", async () => {
        fetches.respond(() => json(STATS));
        const view = render(<SearchStats onError={() => false} />);
        await view.findByText(/12 пошуків/);
        const toggle = () =>
            view.getByRole('button', { name: 'Найпопулярніші карти' });
        const popular = () => table(view, 'Найпопулярніші карти');
        expect(toggle().getAttribute('aria-expanded')).toBe('true');
        expect(within(popular()).getByRole('table')).toBeTruthy();

        fireEvent.click(toggle());
        expect(toggle().getAttribute('aria-expanded')).toBe('false');
        expect(within(popular()).queryByRole('table')).toBeNull();
        expect(
            within(popular()).getByRole('button', { name: 'Excel' })
        ).toBeTruthy();
        // the others stay open
        expect(
            within(
                table(view, 'Карти, яких немає в жодному магазині')
            ).getByRole('table')
        ).toBeTruthy();

        fireEvent.click(view.getByRole('button', { name: '7 днів' }));
        await view.findByRole('button', { name: '7 днів', pressed: true });
        await waitFor(() => expect(fetches.calls).toHaveLength(2));
        await view.findByText(/12 пошуків/);
        expect(toggle().getAttribute('aria-expanded')).toBe('false');

        fireEvent.click(toggle());
        expect(within(popular()).getByRole('table')).toBeTruthy();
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
            '/api/stats?days=30',
            '/api/stats?days=7'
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
