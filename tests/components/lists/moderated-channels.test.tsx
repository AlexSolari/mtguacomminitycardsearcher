import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { Moderation } from '@/components/lists/moderation';
import type { ModeratedChannel, UnclearPost } from '@/shared/account';
import { fakeFetch, json, type FetchCall } from '../../fake-fetch';

useDom();
const fetches = fakeFetch();

const channel = (over: Partial<ModeratedChannel> = {}): ModeratedChannel => ({
    username: 'mtg_tradepost',
    title: 'MTG Tradepost',
    status: 'pending',
    firstSeenAt: 1_797_000_000_000,
    reviewedAt: null,
    offers: 5,
    unclearCount: 1,
    unclear: [
        {
            post: 'https://t.me/mtg_tradepost/3418',
            caption: '2x A\n3x B\n300 грн за все',
            reason: 'mixed-lot',
            postedAt: 1_797_000_001_000,
            suggestion: null,
            pick: null
        }
    ],
    cards: [
        {
            post: 'https://t.me/mtg_tradepost/3423',
            card: 'Stormwing Entity',
            image: null,
            quantity: 4,
            priceUah: 15,
            foil: false,
            postedAt: 1_797_000_000_000,
            manual: false
        },
        {
            post: 'https://t.me/mtg_tradepost/3424',
            card: 'Sol Ring',
            image: null,
            quantity: 1,
            priceUah: 100,
            foil: true,
            postedAt: 1_797_000_002_000,
            manual: true
        }
    ],
    ...over
});

function server(channels: ModeratedChannel[]) {
    fetches.respond(({ method, url }: FetchCall) => {
        const { pathname } = new URL(url, 'http://localhost');
        if (method === 'GET' && pathname === '/api/admin/channels')
            return json(channels);
        if (method === 'POST') return new Response(null, { status: 204 });
        return new Response(null, { status: 404 });
    });
}

const open = async () => {
    history.replaceState(null, '', '/admin?tab=channels');
    const view = render(<Moderation />);
    await view.findByText('MTG Tradepost');
    return view;
};

describe('the channels tab', () => {
    test('shows each channel with what it offers, and its unclear posts, look-only', async () => {
        server([channel()]);
        const view = await open();
        expect(
            view
                .getAllByRole('button', { pressed: true })
                .map((b) => b.textContent)
        ).toEqual(['Канали']);
        expect(view.getByText(/на перевірці/)).toBeTruthy();
        expect(view.getByText(/5 пропозицій/)).toBeTruthy();
        expect(view.getByText(/1 допис/)).toBeTruthy();
        expect(
            view.getByText('лот із різних карт, ціна одна', { exact: false })
        ).toBeTruthy();
        expect(view.getByText(/300 грн за все/)).toBeTruthy();
        expect(
            within(
                view
                    .getByText('Дописи, які не вдалося розібрати')
                    .closest('details')!
            )
                .getByRole('link', { name: /допис/ })
                .getAttribute('href')
        ).toBe('https://t.me/mtg_tradepost/3418');
        // no search box here, and only the channel's own actions
        expect(view.queryByRole('searchbox')).toBeNull();
        expect(view.getByRole('button', { name: 'Схвалити' })).toBeTruthy();
        expect(view.getByRole('button', { name: 'Відхилити' })).toBeTruthy();
    });

    test('approving or rejecting a channel posts the decision and reloads', async () => {
        server([channel()]);
        const view = await open();
        fireEvent.click(view.getByRole('button', { name: 'Схвалити' }));
        await waitFor(() =>
            expect(
                fetches.calls
                    .filter((c) => c.method === 'POST')
                    .map((c) => [c.url, c.body])
            ).toEqual([
                ['/api/admin/channels/mtg_tradepost', { status: 'approved' }]
            ])
        );
        await waitFor(() =>
            expect(
                fetches.calls.filter((c) => c.method === 'GET')
            ).toHaveLength(2)
        );
        fireEvent.click(view.getByRole('button', { name: 'Відхилити' }));
        await waitFor(() =>
            expect(
                fetches.calls.filter((c) => c.method === 'POST').at(-1)!.body
            ).toEqual({
                status: 'rejected'
            })
        );
    });

    test('an approved channel can only be rejected, a rejected one only approved', async () => {
        server([
            channel({ status: 'approved' }),
            channel({
                username: 'other_chan',
                title: 'Other',
                status: 'rejected',
                unclear: [],
                unclearCount: 0
            })
        ]);
        const view = await open();
        expect(view.getAllByRole('button', { name: 'Схвалити' })).toHaveLength(
            1
        );
        expect(view.getAllByRole('button', { name: 'Відхилити' })).toHaveLength(
            1
        );
    });

    test('no channels yet', async () => {
        server([]);
        history.replaceState(null, '', '/admin?tab=channels');
        const view = render(<Moderation />);
        await view.findByText('Каналів із пропозиціями ще немає.');
    });

    test('lists the cards the channel offers, which moderators picked marked as such', async () => {
        server([channel({ offers: 2 })]);
        const view = await open();
        const section = view.getByText('Завантажені карти').closest('details')!;
        expect(section.textContent).toContain('Stormwing Entity');
        expect(section.textContent).toContain('4 × 15 ₴');
        expect(section.textContent).toContain('Sol Ring');
        expect(section.textContent).toContain('1 × 100 ₴, фойла');
        expect(section.textContent).toContain('вибрано вручну');
        expect(section.textContent).not.toContain('Показано найновіші');
        expect(
            within(section)
                .getAllByRole('link', { name: /допис/ })
                .map((a) => a.getAttribute('href'))
        ).toEqual([
            'https://t.me/mtg_tradepost/3423',
            'https://t.me/mtg_tradepost/3424'
        ]);
    });

    test('says when only the newest cards are shown', async () => {
        server([channel({ offers: 150 })]);
        const view = await open();
        expect(view.getByText(/Показано найновіші 2 з 150/)).toBeTruthy();
    });

    test('no cards section for a channel that offers none', async () => {
        server([channel({ cards: [], offers: 0 })]);
        const view = await open();
        expect(view.queryByText('Завантажені карти')).toBeNull();
    });
});

describe('picking the card of an unclear post', () => {
    const post = (over: Partial<UnclearPost> = {}): UnclearPost => ({
        ...channel().unclear[0]!,
        ...over
    });
    const scryfall = (names: string[]) =>
        fetches.respond(({ method, url }: FetchCall) => {
            const { pathname, hostname } = new URL(url, 'http://localhost');
            if (hostname === 'api.scryfall.com') return json({ data: names });
            if (method === 'GET' && pathname === '/api/admin/channels')
                return json([channel({ unclear: [post()] })]);
            if (method === 'POST') return new Response(null, { status: 204 });
            return new Response(null, { status: 404 });
        });
    const posts = () =>
        fetches.calls
            .filter((c) => c.method === 'POST')
            .map((c) => [c.url, c.body]);

    const form = async (
        unclear: UnclearPost,
        saved: ModeratedChannel[] = []
    ) => {
        let channels = [channel({ unclear: [unclear] })];
        fetches.respond(({ method, url, body }: FetchCall) => {
            const { pathname, hostname } = new URL(url, 'http://localhost');
            if (hostname === 'api.scryfall.com')
                return json({ data: ['Sol Ring', 'Sol Talisman'] });
            if (method === 'GET' && pathname === '/api/admin/channels')
                return json(saved.length ? saved : channels);
            if (pathname === '/api/admin/channel-picks' && method === 'POST') {
                const pick = body as { card: string };
                if (pick.card === 'Nonexistent')
                    return json({ error: 'unknown-card' }, 422);
                channels = [
                    channel({
                        unclear: [
                            {
                                ...unclear,
                                pick: { ...(body as any), card: 'Sol Ring' }
                            }
                        ]
                    })
                ];
                return new Response(null, { status: 204 });
            }
            if (method === 'DELETE') {
                channels = [channel({ unclear: [{ ...unclear, pick: null }] })];
                return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 404 });
        });
        history.replaceState(null, '', '/admin?tab=channels');
        const view = render(<Moderation />);
        await view.findByText('MTG Tradepost');
        fireEvent.click(view.getByText('Дописи, які не вдалося розібрати'));
        return view;
    };

    test('a pick form opens on a post, with the quantity at 1 and the price blank', async () => {
        const view = await form(post());
        expect(view.queryByLabelText('Карта')).toBeNull();
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        expect(
            (view.getByLabelText('Кількість') as HTMLInputElement).value
        ).toBe('1');
        expect((view.getByLabelText(/Ціна/) as HTMLInputElement).value).toBe(
            ''
        );
        expect((view.getByLabelText('Фойла') as HTMLInputElement).checked).toBe(
            false
        );
        // nothing to save until a card and a price are there
        expect(
            (
                view.getByRole('button', {
                    name: 'Зберегти'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });

    test('what the post said of its price is already in the form', async () => {
        const view = await form(
            post({ suggestion: { quantity: 4, priceUah: 15, foil: true } })
        );
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        expect(
            (view.getByLabelText('Кількість') as HTMLInputElement).value
        ).toBe('4');
        expect((view.getByLabelText(/Ціна/) as HTMLInputElement).value).toBe(
            '15'
        );
        expect((view.getByLabelText('Фойла') as HTMLInputElement).checked).toBe(
            true
        );
    });

    test('suggests names from Scryfall as the card is typed', async () => {
        const view = await form(post());
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        fireEvent.change(view.getByLabelText('Карта'), {
            target: { value: 'sol' }
        });
        await waitFor(() =>
            expect(
                [...view.container.querySelectorAll('datalist option')].map(
                    (o) => o.getAttribute('value')
                )
            ).toEqual(['Sol Ring', 'Sol Talisman'])
        );
        const asked = fetches.calls.find((c) =>
            c.url.includes('api.scryfall.com')
        )!;
        expect(new URL(asked.url).searchParams.get('q')).toBe('sol');
    });

    test('saves the card with its quantity and price, then shows it picked', async () => {
        const view = await form(post());
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        fireEvent.change(view.getByLabelText('Карта'), {
            target: { value: 'Sol Ring' }
        });
        fireEvent.change(view.getByLabelText('Кількість'), {
            target: { value: '2' }
        });
        fireEvent.change(view.getByLabelText(/Ціна/), {
            target: { value: '150' }
        });
        fireEvent.click(view.getByLabelText('Фойла'));
        fireEvent.click(view.getByRole('button', { name: 'Зберегти' }));
        await view.findByText(/Вибрано: Sol Ring · 2 × 150 ₴, фойла/);
        expect(posts()).toContainEqual([
            '/api/admin/channel-picks',
            {
                post: 'https://t.me/mtg_tradepost/3418',
                caption: '2x A\n3x B\n300 грн за все',
                card: 'Sol Ring',
                quantity: 2,
                priceUah: 150,
                foil: true
            }
        ]);
        await view.findByText('Карту вибрано.');
    });

    test('the posts stay open after a pick, and after taking it back its form is closed', async () => {
        const view = await form(post());
        const posts = view
            .getByText('Дописи, які не вдалося розібрати')
            .closest('details')!;
        posts.open = true;
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        fireEvent.change(view.getByLabelText('Карта'), {
            target: { value: 'Sol Ring' }
        });
        fireEvent.change(view.getByLabelText(/Ціна/), {
            target: { value: '150' }
        });
        fireEvent.click(view.getByRole('button', { name: 'Зберегти' }));
        fireEvent.click(
            await view.findByRole('button', { name: 'Скасувати вибір' })
        );
        await view.findByRole('button', { name: 'Вибрати карту' });
        expect(posts.isConnected).toBe(true);
        expect(posts.open).toBe(true);
        expect(view.queryByLabelText('Карта')).toBeNull();
    });

    test('says why a card was refused, and keeps the form', async () => {
        const view = await form(post());
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        fireEvent.change(view.getByLabelText('Карта'), {
            target: { value: 'Nonexistent' }
        });
        fireEvent.change(view.getByLabelText(/Ціна/), {
            target: { value: '10' }
        });
        fireEvent.click(view.getByRole('button', { name: 'Зберегти' }));
        await view.findByText(/Scryfall не знає такої карти/);
        expect(
            (
                view.getByRole('button', {
                    name: 'Зберегти'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(false);
        expect((view.getByLabelText('Карта') as HTMLInputElement).value).toBe(
            'Nonexistent'
        );
    });

    test('a quantity or price out of range can’t be saved', async () => {
        const view = await form(post());
        fireEvent.click(view.getByRole('button', { name: 'Вибрати карту' }));
        fireEvent.change(view.getByLabelText('Карта'), {
            target: { value: 'Sol Ring' }
        });
        const save = view.getByRole('button', {
            name: 'Зберегти'
        }) as HTMLButtonElement;
        fireEvent.change(view.getByLabelText(/Ціна/), {
            target: { value: '10' }
        });
        expect(save.disabled).toBe(false);
        for (const [label, value] of [
            [/Ціна/, '0'],
            [/Ціна/, '1.5'],
            [/Ціна/, '1000001'],
            ['Кількість', '0'],
            ['Кількість', '1000']
        ] as const) {
            const field = view.getByLabelText(label) as HTMLInputElement;
            const before = field.value;
            fireEvent.change(field, { target: { value } });
            expect(save.disabled).toBe(true);
            fireEvent.change(field, { target: { value: before } });
        }
    });

    test('a picked post shows its card, and the pick can be taken back', async () => {
        const view = await form(
            post({
                pick: {
                    card: 'Sol Ring',
                    quantity: 1,
                    priceUah: 100,
                    foil: false
                }
            })
        );
        expect(view.getByText(/Вибрано: Sol Ring · 1 × 100 ₴/)).toBeTruthy();
        expect(
            view.queryByRole('button', { name: 'Вибрати карту' })
        ).toBeNull();
        fireEvent.click(view.getByRole('button', { name: 'Скасувати вибір' }));
        await view.findByRole('button', { name: 'Вибрати карту' });
        expect(fetches.calls.find((c) => c.method === 'DELETE')!.body).toEqual({
            post: 'https://t.me/mtg_tradepost/3418',
            caption: '2x A\n3x B\n300 грн за все'
        });
    });
});
