import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render, within } from '@testing-library/react';
import { CardSection } from '@/components/search/card-section';
import type { CardResult, SearchResult } from '@/shared/search-result';

useDom();

let n = 0;
const offer = (patch: Partial<CardResult> = {}): CardResult => ({
    shop: 'gin',
    name: 'Sol Ring',
    url: `https://example.com/${++n}`,
    image: null,
    price: 100,
    ...patch
});
const result = (patch: Partial<SearchResult> = {}): SearchResult => ({
    card: 'Sol Ring',
    links: [],
    errors: [],
    ...patch
});

const trader = offer({
    shop: 'traders',
    price: null,
    usdPrice: 2,
    url: 'https://t.me/someone',
    seller: {
        name: 'Someone',
        username: 'someone',
        list: 'https://www.moxfield.com/decks/x',
        listTitle: null,
        updatedAt: 0,
        printing: null
    }
});
const auction = offer({
    shop: 'paytowin',
    auction: {
        currentBid: null,
        startingPrice: 50,
        buyNow: null,
        endsAt: '2026-12-31T00:00:00Z',
        bids: 0
    }
});
const fuzzy = offer({ name: 'Sol Ring Token' });
const art = offer({ name: 'Sol Ring // Sol Ring', artSeries: true });

// The group dividers' labels, in the order they're on the page (GroupDivider: the label is its first span).
const dividers = (section: HTMLElement) =>
    [...section.querySelectorAll('.pt-2')].map(
        (d) => d.querySelector(':scope > span')?.textContent
    );

describe('CardSection', () => {
    test('groups the offers: exact matches, auctions, traders, then other matches and Art Series', () => {
        const { container } = render(
            <CardSection
                result={result({
                    links: [art, fuzzy, trader, auction, offer()]
                })}
                count={1}
            />
        );
        expect(dividers(container)).toEqual([
            'Аукціони',
            'Гравці та канали',
            'Інші збіги',
            'Art Series'
        ]);
    });

    test("a sale channel's offer shares the traders' section, with the price its post asks and a link to the post", () => {
        const channel = offer({
            shop: 'traders',
            price: null,
            askingUah: 15,
            stock: 4,
            url: 'https://t.me/mtg_tradepost/3423',
            seller: {
                name: 'MTG Tradepost',
                username: 'mtg_tradepost',
                list: 'https://t.me/mtg_tradepost/3423',
                listTitle: null,
                updatedAt: Date.parse('2026-12-17T12:00:00Z'),
                printing: 'Fresh unban',
                fromChannel: {
                    channel: 'MTG Tradepost',
                    post: 'https://t.me/mtg_tradepost/3423'
                }
            }
        });
        const view = render(
            <CardSection
                result={result({ links: [trader, channel, offer()] })}
                count={1}
            />
        );
        expect(dividers(view.container)).toEqual(['Гравці та канали']);
        // both views are rendered: the price twice, never best-price, and under the channel's name, not @username
        expect(
            view.getAllByText('15 ₴', { exact: false }).length
        ).toBeGreaterThan(0);
        expect(view.getAllByText('MTG Tradepost').length).toBeGreaterThan(0);
        expect(view.queryByText('@mtg_tradepost')).toBeNull();
        // the post's note isn't shown, only its date
        expect(view.queryByText(/Fresh unban/)).toBeNull();
        expect(view.getAllByText(/допис 17 груд\./).length).toBeGreaterThan(0);
        expect(
            view
                .getAllByRole('link')
                .some(
                    (a) =>
                        a.getAttribute('href') ===
                        'https://t.me/mtg_tradepost/3423'
                )
        ).toBe(true);
    });

    test('players first: their section, then the shops under a divider of their own', () => {
        const { container } = render(
            <CardSection
                result={result({ links: [auction, trader, offer()] })}
                count={1}
                order='players'
            />
        );
        expect(dividers(container)).toEqual([
            'Гравці та канали',
            'Магазини',
            'Аукціони'
        ]);
    });

    test("mixed: one list by UAH, players at the NBU's rate, with a note naming it", () => {
        const view = render(
            <CardSection
                result={result({
                    links: [
                        offer({ price: 150 }),
                        offer({ price: 120 }),
                        trader,
                        auction
                    ]
                })}
                count={1}
                order='mixed'
                nbu={{ rate: 41.62, date: '2026-12-21' }}
            />
        );
        // no sellers' section: they're in the main list; auctions keep theirs
        expect(dividers(view.container)).toEqual(['Аукціони']);
        expect(
            view.getByText(
                /за курсом НБУ на 21\.12\.2026: \$1 = 41,62 ₴\. Ціни гравців і каналів — для орієнтиру/
            )
        ).toBeTruthy();
        // $2 at 41.62 = 83 ₴, before the shop's 120 ₴, in the table's rows (the tiles repeat them)
        const rows = view.getAllByRole('row').map((r) => r.textContent ?? '');
        const at = (text: string) => rows.findIndex((r) => r.includes(text));
        expect(at('83 ₴')).toBeGreaterThan(0);
        expect(at('83 ₴')).toBeLessThan(at('120 ₴'));
        expect(view.getAllByText('TCGplayer $2.00').length).toBeGreaterThan(0);
        // the cheapest shop offer keeps the best price, not the cheaper player
        const badge = view.getByText('Найкраща ціна').closest('.group')!;
        expect(badge.textContent).toContain('120 ₴');
    });

    test("mixed without the NBU's rate: players without their own stay in dollars, and the note says why", () => {
        const view = render(
            <CardSection
                result={result({ links: [offer(), trader] })}
                count={1}
                order='mixed'
            />
        );
        expect(view.getByText(/Курс НБУ зараз недоступний/)).toBeTruthy();
        expect(view.getAllByText('$2.00').length).toBeGreaterThan(0);
    });

    test('with exact matches, other matches and Art Series start collapsed, and open on a click', () => {
        const view = render(
            <CardSection
                result={result({ links: [offer(), fuzzy, art] })}
                count={1}
            />
        );
        const other = view.getByRole('button', { name: /Інші збіги/ });
        const artButton = view.getByRole('button', { name: /Art Series/ });
        expect(other.getAttribute('aria-expanded')).toBe('false');
        expect(artButton.getAttribute('aria-expanded')).toBe('false');
        expect(view.queryAllByText('Sol Ring Token')).toHaveLength(0);

        fireEvent.click(other);
        expect(other.getAttribute('aria-expanded')).toBe('true');
        // both views are rendered, the table's and the tiles'
        expect(view.getAllByText('Sol Ring Token').length).toBeGreaterThan(0);
        // the panel it controls is the one that opened
        const panel = document.getElementById(
            other.getAttribute('aria-controls')!
        )!;
        expect(
            within(panel).getAllByText('Sol Ring Token').length
        ).toBeGreaterThan(0);
        expect(artButton.getAttribute('aria-expanded')).toBe('false');
    });

    test('without exact matches, other matches are the result: open, and named as such', () => {
        const view = render(
            <CardSection result={result({ links: [fuzzy, art] })} count={1} />
        );
        expect(view.queryByRole('button', { name: /схожі назви/ })).toBeNull();
        expect(
            view.getByText('Точних збігів немає · схожі назви')
        ).toBeTruthy();
        expect(view.getAllByText('Sol Ring Token').length).toBeGreaterThan(0);
        // Art Series is still secondary to them
        expect(
            view
                .getByRole('button', { name: /Art Series/ })
                .getAttribute('aria-expanded')
        ).toBe('false');
    });

    test('Art Series alone is the result, open', () => {
        const view = render(
            <CardSection result={result({ links: [art] })} count={1} />
        );
        expect(view.queryByRole('button', { name: /Art Series/ })).toBeNull();
        expect(
            view.getAllByText('Sol Ring // Sol Ring').length
        ).toBeGreaterThan(0);
    });

    test("a shop's error shows in the header, and a blocked shop gets a tile to check it by hand", () => {
        const view = render(
            <CardSection
                result={result({
                    links: [offer()],
                    errors: [
                        { shop: 'nerdik', message: 'HTTP 403', status: 403 },
                        { shop: 'carton', message: 'HTTP 500', status: 500 }
                    ]
                })}
                count={1}
            />
        );
        expect(
            view.getByText('Пошук у Nerdik не вдався (HTTP 403)')
        ).toBeTruthy();
        expect(
            view.getByText('Пошук у CartOn не вдався (HTTP 500)')
        ).toBeTruthy();
        expect(view.getByText('Перевірте вручну')).toBeTruthy();
        // only Nerdik's: CartOn has no search page to link, and a 500 isn't a block
        const links = [
            ...view.container.querySelectorAll<HTMLAnchorElement>(
                'a[href*="?q="]'
            )
        ].map((a) => a.href);
        expect(links).toEqual([
            'https://nerdik.club/katalog/search/?q=Sol+Ring'
        ]);
    });

    test('a failed request says so without naming a shop', () => {
        const view = render(
            <CardSection
                result={result({ errors: [{ message: 'connection closed' }] })}
                count={1}
            />
        );
        expect(
            view.getByText('Не вдалося виконати пошук: connection closed')
        ).toBeTruthy();
        // an error isn't "not found"
        expect(view.queryByText('Не знайдено в жодному магазині.')).toBeNull();
    });

    test('names the shops still searching', () => {
        const view = render(
            <CardSection
                result={result({
                    links: [offer()],
                    pending: ['carton', 'gin']
                })}
                count={1}
            />
        );
        expect(view.getByText('Ще шукаємо в CartOn, MTGin…')).toBeTruthy();
    });

    test('counts the offers the filters hide, and says when they hide all of them', () => {
        const some = render(
            <CardSection
                result={result({ links: [offer()] })}
                count={1}
                hidden={3}
            />
        );
        expect(some.getByText(/приховано 3/)).toBeTruthy();
        some.unmount();

        const all = render(
            <CardSection result={result()} count={1} hidden={2} />
        );
        expect(
            all.getByText('Жодна пропозиція не відповідає фільтрам.')
        ).toBeTruthy();
        expect(all.queryByText('Не знайдено в жодному магазині.')).toBeNull();
    });

    test('a finished search with no offers says nothing was found', () => {
        const view = render(<CardSection result={result()} count={1} />);
        expect(view.getByText('Не знайдено в жодному магазині.')).toBeTruthy();
    });

    test('shows the corrected name, the copies wanted and the lowest price', () => {
        const view = render(
            <CardSection
                result={result({
                    typed: 'sol rnig',
                    links: [offer({ price: 120 }), offer({ price: 80 })]
                })}
                count={3}
            />
        );
        expect(view.getByText('Виправлено з «sol rnig»')).toBeTruthy();
        expect(view.getByRole('heading').textContent).toBe('Sol Ring×3');
        expect(view.getByText('2 пропозиції')).toBeTruthy();
    });

    test('re-renders only when its result changes (memo: a big list has thousands of tiles)', () => {
        // the section reads `errors` each time it renders, so counting the reads counts its renders
        let renders = 0;
        const counted = (r: SearchResult) =>
            Object.defineProperty({ ...r }, 'errors', {
                get: () => (renders++, [])
            }) as SearchResult;
        const base = result({ links: [offer()] });
        const same = counted(base);
        const view = render(<CardSection result={same} count={1} />);
        const first = renders;
        expect(first).toBeGreaterThan(0);

        view.rerender(<CardSection result={same} count={1} />);
        expect(renders).toBe(first);

        // a new result object, as each streamed update is
        view.rerender(<CardSection result={counted(base)} count={1} />);
        expect(renders).toBeGreaterThan(first);
    });
});
