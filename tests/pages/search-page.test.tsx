import { useDom } from '../dom';
import { describe, expect, test } from 'bun:test';
import {
    act,
    fireEvent,
    render,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SearchPage } from '@/pages/search-page';
import { fakeFetch, json, streamed } from '../fake-fetch';

useDom();
const fetches = fakeFetch();

// /api/search answers with a stream that stays open: the page shows the search under way
const searching = () =>
    fetches.respond(({ url, signal }) =>
        url === '/api/search'
            ? streamed(signal).response
            : new Response(null, { status: 404 })
    );

const searchButton = (view: ReturnType<typeof render>) =>
    view.getByRole('button', { name: /Шукати/ }) as HTMLButtonElement;
const cardList = (view: ReturnType<typeof render>) =>
    view.getByLabelText('Список карт') as HTMLTextAreaElement;
// the folded list's bar (the header's title reopens the list too, with the same title)
const listBar = (view: ReturnType<typeof render>) =>
    view.getByText('Змінити').closest('button')!;
// what the page asked for, besides the footer's question whether there's a card to donate to
const requests = () => fetches.calls.filter((c) => c.url !== '/api/support');
const searchBodies = () =>
    fetches.calls.filter((c) => c.url === '/api/search').map((c) => c.body);

describe('SearchPage', () => {
    test('a shared link fills in the card list and searches it at once', async () => {
        searching();
        history.replaceState(null, '', '/?q=2+Sol+Ring&q=Opt#plan');
        const view = render(<SearchPage />);

        await waitFor(() => expect(searchBodies()).toHaveLength(1));
        expect(searchBodies()[0]).toEqual({ cards: ['Sol Ring', 'Opt'] });
        // the list folds into its bar, and the address keeps the search and the hash
        expect(view.queryByLabelText('Список карт')).toBeNull();
        const bar = listBar(view);
        expect(bar.textContent).toContain('Sol Ring · Opt');
        expect(location.search + location.hash).toBe(
            '?q=2+Sol+Ring&q=Opt#plan'
        );
    });

    describe('the address stays the search on screen', () => {
        const address = () => location.search + location.hash;
        const searchFor = (view: ReturnType<typeof render>, text: string) => {
            fireEvent.click(listBar(view));
            fireEvent.change(cardList(view), { target: { value: text } });
            fireEvent.click(searchButton(view));
        };
        // the browser moves between its entries a moment after it's asked to
        const settle = () => act(() => Bun.sleep(20));
        const show = async (
            view: ReturnType<typeof render>,
            name: 'Розподіл по магазинах' | 'Плитки'
        ) => {
            fireEvent.click(view.getByRole('radio', { name }));
            await settle();
        };
        const planShown = (view: ReturnType<typeof render>) =>
            view.queryByRole('heading', { name: 'Розподіл по магазинах' }) !==
            null;
        const searched = async (url: string) => {
            searching();
            history.replaceState(null, '', url);
            const view = render(<SearchPage />);
            await waitFor(() => expect(searchBodies()).toHaveLength(1));
            return view;
        };

        test.each(['Back', 'the view switch'])(
            'after a search made in the order plan, which %s closes',
            async (how) => {
                const view = await searched('/?q=Opt');
                await show(view, 'Розподіл по магазинах');
                expect(address()).toBe('?q=Opt#plan');
                searchFor(view, '2 Daze');
                expect(address()).toBe('?q=2+Daze#plan');

                if (how === 'Back') {
                    history.back();
                    await settle();
                } else await show(view, 'Плитки');
                expect(planShown(view)).toBe(false);
                expect(address()).toBe('?q=2+Daze');
                // moving about never searches again
                expect(searchBodies()).toHaveLength(2);
            }
        );

        test('after a search made in the results, when Forward opens the plan again', async () => {
            const view = await searched('/?q=Opt');
            await show(view, 'Розподіл по магазинах');
            await show(view, 'Плитки');
            searchFor(view, 'Daze');
            // Forward, by hand: happy-dom's replaceState drops the entries ahead, which browsers keep
            history.pushState({ plan: true }, '', '?q=Opt#plan');
            act(() => void dispatchEvent(new PopStateEvent('popstate')));
            expect(planShown(view)).toBe(true);
            expect(address()).toBe('?q=Daze#plan');
            // and the plan still closes to the results
            await show(view, 'Плитки');
            expect(planShown(view)).toBe(false);
            expect(address()).toBe('?q=Daze');
            expect(searchBodies()).toHaveLength(2);
        });
    });

    test('a link from the statistics searches marked, so it is not counted; the address drops the mark, and searching again counts', async () => {
        searching();
        history.replaceState(null, '', '/?q=Sol+Ring&from=stats');
        const view = render(<SearchPage />);

        await waitFor(() => expect(searchBodies()).toHaveLength(1));
        expect(searchBodies()[0]).toEqual({
            cards: ['Sol Ring'],
            fromStats: true
        });
        expect(location.search).toBe('?q=Sol+Ring');

        fireEvent.click(listBar(view));
        fireEvent.click(searchButton(view));
        expect(searchBodies()[1]).toEqual({ cards: ['Sol Ring'] });
    });

    test('the landing page has the card list ready for typing, and searches nothing', async () => {
        const view = render(<SearchPage />);
        expect(document.activeElement).toBe(cardList(view));
        expect(searchButton(view).disabled).toBe(true);
        await act(() => Bun.sleep(5));
        expect(requests()).toHaveLength(0);
    });

    test('searching puts the list in the address and folds it; the bar opens it again', async () => {
        searching();
        const view = render(<SearchPage />);
        fireEvent.change(cardList(view), {
            target: { value: '4 Lightning Bolt\nCounterspell' }
        });
        expect(view.getByText('2 карти')).toBeTruthy();
        fireEvent.click(searchButton(view));

        expect(searchBodies()).toEqual([
            { cards: ['Lightning Bolt', 'Counterspell'] }
        ]);
        expect(location.search).toBe('?q=4+Lightning+Bolt&q=Counterspell');
        expect(view.queryByLabelText('Список карт')).toBeNull();

        fireEvent.click(listBar(view));
        // the list is back, with what was typed, beside the results; while they come in, the button restarts the search
        expect(cardList(view).value).toBe('4 Lightning Bolt\nCounterspell');
        expect(searchButton(view).textContent).toBe('Шукати заново');
        fireEvent.click(view.getByRole('button', { name: 'Згорнути список' }));
        expect(view.queryByLabelText('Список карт')).toBeNull();
    });

    describe('keyboard focus stays on the page', () => {
        // compared as yes or no: a failed toBe prints both elements, too slow for waitFor to try again
        const focused = (element: () => HTMLElement) =>
            waitFor(() =>
                expect(document.activeElement === element()).toBe(true)
            );

        test('folding the list, by a search or by hand, moves it to the bar', async () => {
            searching();
            const view = render(<SearchPage />);
            fireEvent.change(cardList(view), { target: { value: 'Opt' } });
            fireEvent.keyDown(cardList(view), { key: 'Enter', ctrlKey: true });
            await focused(() => listBar(view));

            fireEvent.click(listBar(view));
            await focused(() => cardList(view));
            fireEvent.click(
                view.getByRole('button', { name: 'Згорнути список' })
            );
            await focused(() => listBar(view));
        });

        test('a shared link leaves it at the top of the page', async () => {
            searching();
            history.replaceState(null, '', '/?q=Opt');
            const view = render(<SearchPage />);
            await waitFor(() => expect(searchBodies()).toHaveLength(1));
            await act(() => Bun.sleep(40));
            expect(document.activeElement === listBar(view)).toBe(false);
        });

        test('opening and leaving the order plan with the arrow keys keeps it on the view switch', async () => {
            searching();
            history.replaceState(null, '', '/?q=Opt');
            const view = render(<SearchPage />);
            await waitFor(() => expect(searchBodies()).toHaveLength(1));
            const user = userEvent.setup({ document });
            const radio = (name: string) =>
                view.getByRole('radio', { name }) as HTMLInputElement;
            const on = async (name: string) => {
                await waitFor(() => expect(radio(name).checked).toBe(true));
                await focused(() => radio(name));
            };

            act(() => radio('Плитки').focus());
            await user.keyboard('{ArrowRight}');
            await on('Таблиця');
            await user.keyboard('{ArrowRight}');
            await on('Розподіл по магазинах');
            await user.keyboard('{ArrowLeft}');
            await on('Таблиця');
        });
    });

    test('the landing page invites to the statistics and to adding a list', () => {
        const view = render(<SearchPage />);
        expect(
            view
                .getByRole('link', { name: /Статистика пошуків/ })
                .getAttribute('href')
        ).toBe('/stats');
        expect(
            view
                .getByRole('link', { name: /Додати список/ })
                .getAttribute('href')
        ).toBe('/lists');
    });

    test('Ctrl+Enter in the list searches', () => {
        searching();
        const view = render(<SearchPage />);
        fireEvent.change(cardList(view), { target: { value: 'Opt' } });
        fireEvent.keyDown(cardList(view), { key: 'Enter' });
        expect(searchBodies()).toHaveLength(0);
        fireEvent.keyDown(cardList(view), { key: 'Enter', ctrlKey: true });
        expect(searchBodies()).toEqual([{ cards: ['Opt'] }]);
    });

    test("the order switch shows with players' offers; «Разом» asks for the NBU's rate once and is remembered", async () => {
        const stream = streamed();
        fetches.respond(({ url }) =>
            url === '/api/search'
                ? stream.response
                : url === '/api/usd-rate'
                  ? json({ rate: 41.62, date: '2026-12-21' })
                  : new Response(null, { status: 404 })
        );
        history.replaceState(null, '', '/?q=Sol+Ring');
        const view = render(<SearchPage />);
        await waitFor(() => expect(searchBodies()).toHaveLength(1));
        act(() => {
            stream.write(
                JSON.stringify({
                    index: 0,
                    result: {
                        card: 'Sol Ring',
                        errors: [],
                        links: [
                            {
                                shop: 'gin',
                                name: 'Sol Ring',
                                url: 'https://example.com/1',
                                image: null,
                                price: 120
                            },
                            {
                                shop: 'traders',
                                name: 'Sol Ring',
                                url: 'https://t.me/someone',
                                image: null,
                                price: null,
                                usdPrice: 2,
                                seller: {
                                    name: 'Someone',
                                    username: 'someone',
                                    list: 'https://www.moxfield.com/decks/x',
                                    listTitle: null,
                                    updatedAt: 0,
                                    printing: null
                                }
                            }
                        ]
                    }
                }) + '\n'
            );
            stream.end();
        });

        const mixed = await view.findByRole('radio', { name: 'Разом' });
        fireEvent.click(mixed);
        await waitFor(() =>
            expect(view.getByText(/\$1 = 41,62 ₴/)).toBeTruthy()
        );
        expect(
            fetches.calls.filter((c) => c.url === '/api/usd-rate')
        ).toHaveLength(1);
        expect(localStorage.getItem('searcher:order')).toBe('mixed');
        localStorage.removeItem('searcher:order');
    });

    test('asks for a donation, only by link, once the search has finished and found something', async () => {
        let stream = streamed();
        fetches.respond(({ url }) =>
            url === '/api/search'
                ? stream.response
                : url === '/api/support'
                  ? json({
                        cardNumber: '4242424242424242',
                        link: 'https://www.privat24.ua/send/abc12'
                    })
                  : new Response(null, { status: 404 })
        );
        const answer = (links: unknown[], pending?: string[]) =>
            act(async () => {
                stream.write(
                    JSON.stringify({
                        index: 0,
                        result: { card: 'Sol Ring', errors: [], links, pending }
                    }) + '\n'
                );
                await Bun.sleep(5);
            });
        const offer = {
            shop: 'gin',
            name: 'Sol Ring',
            url: 'https://example.com/1',
            image: null,
            price: 120
        };
        history.replaceState(null, '', '/?q=Sol+Ring');
        const view = render(<SearchPage />);
        await waitFor(() => expect(searchBodies()).toHaveLength(1));
        await view.findByRole('link', { name: 'Підтримати проєкт' });

        await answer([offer], ['carton']);
        expect(view.queryByText('Знайшли, що шукали?')).toBeNull();
        await answer([offer]);
        expect(await view.findByText('Знайшли, що шукали?')).toBeTruthy();
        const line = within(
            view.getByRole('region', { name: 'Знайшли, що шукали?' })
        );
        expect(
            line
                .getByRole('link', { name: 'Підтримати проєкт' })
                .getAttribute('href')
        ).toBe('https://www.privat24.ua/send/abc12');
        expect(view.queryByText('4242 4242 4242 4242')).toBeNull();

        // a search that finds nothing doesn't ask
        stream = streamed();
        fireEvent.click(listBar(view));
        fireEvent.click(searchButton(view));
        await waitFor(() => expect(searchBodies()).toHaveLength(2));
        await answer([]);
        expect(view.queryByText('Знайшли, що шукали?')).toBeNull();
    });

    test('a pasted list link is read, and its cards take its place', async () => {
        const link = 'https://moxfield.com/decks/oEWXWHM5eEGMmopExLWRCA';
        fetches.respond(({ url }) =>
            url === '/api/import-list'
                ? json({
                      title: 'Mono Red',
                      cards: [
                          { name: 'Lightning Bolt', count: 4 },
                          { name: 'Shock', count: 2 }
                      ]
                  })
                : new Response(null, { status: 404 })
        );
        const view = render(<SearchPage />);
        fireEvent.paste(cardList(view), {
            clipboardData: { getData: () => link }
        });
        fireEvent.change(cardList(view), {
            target: { value: `Opt\n${link}` }
        });

        await waitFor(() =>
            expect(cardList(view).value).toBe('Opt\n4 Lightning Bolt\n2 Shock')
        );
        expect(requests().map((c) => [c.url, c.body])).toEqual([
            ['/api/import-list', { link }]
        ]);
        expect(
            view.getByText('Імпортовано 2 карти зі списку «Mono Red»')
        ).toBeTruthy();
        expect(view.queryByRole('button', { name: 'Імпортувати' })).toBeNull();
    });

    test('a list that arrives after a search keeps what was typed since', async () => {
        const link = 'https://www.mtggoldfish.com/deck/123';
        const list = Promise.withResolvers<Response>();
        fetches.respond(({ url, signal }) =>
            url === '/api/import-list'
                ? list.promise
                : url === '/api/search'
                  ? streamed(signal).response
                  : new Response(null, { status: 404 })
        );
        const view = render(<SearchPage />);
        fireEvent.paste(cardList(view), {
            clipboardData: { getData: () => link }
        });
        fireEvent.change(cardList(view), {
            target: { value: `Opt\n${link}` }
        });
        // the search folds the form away while the list is still being read
        fireEvent.click(searchButton(view));
        expect(view.queryByLabelText('Список карт')).toBeNull();
        fireEvent.click(listBar(view));
        fireEvent.change(cardList(view), {
            target: { value: `Opt\n${link}\nDaze` }
        });

        list.resolve(
            json({ title: null, cards: [{ name: 'Shock', count: 2 }] })
        );
        await waitFor(() =>
            expect(cardList(view).value).toBe('Opt\n2 Shock\nDaze')
        );
    });

    describe('an import’s message gives way to the next one’s', () => {
        const link = 'https://www.mtggoldfish.com/deck/123';
        const files = [new File([''], 'empty.txt')];
        const open = () => {
            fetches.respond(({ url }) =>
                url === '/api/import-list'
                    ? json({ title: null, cards: [{ name: 'Opt', count: 1 }] })
                    : new Response(null, { status: 404 })
            );
            const view = render(<SearchPage />);
            return {
                view,
                pasteLink: () =>
                    fireEvent.paste(cardList(view), {
                        clipboardData: { getData: () => link }
                    }),
                dropFile: () =>
                    fireEvent.drop(cardList(view), {
                        dataTransfer: { files, types: ['Files'] }
                    }),
                pickFile: () =>
                    fireEvent.change(
                        view.container.querySelector('input[type=file]')!,
                        { target: { files } }
                    ),
                fromLink: () => !!view.queryByText('Імпортовано 1 карту'),
                fromFile: () =>
                    !!view.queryByText('У empty.txt не знайдено карт')
            };
        };

        test.each(['dropFile', 'pickFile'] as const)(
            'a link’s success doesn’t hide the failure of a file added after it (%s)',
            async (addFile) => {
                const page = open();
                page.pasteLink();
                await waitFor(() => expect(page.fromLink()).toBe(true));
                page[addFile]();
                await waitFor(() => expect(page.fromFile()).toBe(true));
                expect(page.fromLink()).toBe(false);
            }
        );

        test('a file’s message goes as soon as a link is being read', async () => {
            const page = open();
            page.dropFile();
            await waitFor(() => expect(page.fromFile()).toBe(true));
            page.pasteLink();
            expect(page.fromFile()).toBe(false);
            await waitFor(() => expect(page.fromLink()).toBe(true));
        });
    });

    test.each([
        ['one card', ['Opt'], 'Імпортовано 1 карту з 0.txt'],
        ['two cards', ['Opt', 'Shock'], 'Імпортовано 2 карти з 2 файлів'],
        ['nothing', ['', ''], 'У 2 файлах не знайдено карт']
    ])('deck files with %s say so', async (_, texts, expected) => {
        const view = render(<SearchPage />);
        const files = texts.map((text, i) => new File([text], `${i}.txt`));
        fireEvent.drop(cardList(view), {
            dataTransfer: { files, types: ['Files'] }
        });
        await waitFor(() => expect(!!view.queryByText(expected)).toBe(true));
    });

    test.each([
        ['Opt', 'Шукаємо ще 1 карту…'],
        ['Opt\nShock', 'Шукаємо ще 2 карти…']
    ])('a search under way says how many cards are left: %p', (list, left) => {
        searching();
        const view = render(<SearchPage />);
        fireEvent.change(cardList(view), { target: { value: list } });
        fireEvent.click(searchButton(view));
        expect(!!view.queryByText(left)).toBe(true);
    });

    test('a link typed in offers to import it; one that isn’t a list is skipped by the search', async () => {
        const link = 'https://www.mtggoldfish.com/deck/123';
        fetches.respond(({ url }) =>
            url === '/api/import-list'
                ? json({ error: 'invalid-link' }, 400)
                : url === '/api/search'
                  ? streamed().response
                  : new Response(null, { status: 404 })
        );
        const view = render(<SearchPage />);
        fireEvent.change(cardList(view), {
            target: { value: `${link}\nSol Ring` }
        });
        // typing it in reads nothing yet
        expect(requests()).toHaveLength(0);
        fireEvent.click(view.getByRole('button', { name: 'Імпортувати' }));

        await waitFor(() =>
            expect(
                view.getByText(/Посилання не на список MTGGoldfish/)
            ).toBeTruthy()
        );
        expect(cardList(view).value).toBe(`${link}\nSol Ring`);
        fireEvent.click(searchButton(view));
        expect(searchBodies()).toEqual([{ cards: ['Sol Ring'] }]);
    });

    test('a list longer than one search says to split it, and cannot be searched', () => {
        const view = render(<SearchPage />);
        const names = Array.from({ length: 101 }, (_, i) => `Card ${i}`);
        fireEvent.change(cardList(view), {
            target: { value: names.join('\n') }
        });
        expect(view.getByText(/один пошук вміщує до 100/)).toBeTruthy();
        expect(searchButton(view).disabled).toBe(true);
        fireEvent.submit(cardList(view).form!);
        expect(requests()).toHaveLength(0);
    });
});
