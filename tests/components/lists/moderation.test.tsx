import { useDom } from '../../dom';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    spyOn,
    test,
    type Mock
} from 'bun:test';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { Moderation } from '@/components/lists/moderation';
import type { ListStatus, ModeratedList } from '@/shared/account';
import { fakeFetch, json, type FetchCall } from '../../fake-fetch';

useDom();
const fetches = fakeFetch();

// a ban asks first
let confirmBan: Mock<(message?: string) => boolean>;
beforeEach(() => {
    confirmBan = spyOn(globalThis, 'confirm').mockImplementation(() => true);
});
afterEach(() => confirmBan.mockRestore());

const list = (
    id: number,
    status: ListStatus,
    owner = { id: 7, username: 'trader', banned: false }
): ModeratedList => ({
    id,
    source: 'moxfield',
    url: `https://www.moxfield.com/decks/list${id}`,
    title: `List ${id}`,
    status,
    createdAt: 0,
    fetchedAt: null,
    cardCount: 0,
    lastError: null,
    usdRate: null,
    post: null,
    reviewedAt: null,
    owner: { ...owner, displayName: 'Trader', joined: true, usdRate: null }
});

const QUEUES: Record<ListStatus, ModeratedList[]> = {
    pending: [list(1, 'pending')],
    approved: [list(2, 'approved'), list(3, 'approved')],
    rejected: []
};

// The admin API: each queue from QUEUES, a search finds `found`, and every action succeeds (`refreshed` lists the
// ids a refresh queued).
function server({ found = [] as ModeratedList[], refreshed = [2, 3] } = {}) {
    fetches.respond(({ method, url, body }: FetchCall) => {
        const { pathname, searchParams } = new URL(url, 'http://localhost');
        if (method === 'GET' && pathname === '/api/admin/lists') {
            const status = searchParams.get('status') as ListStatus | null;
            return json(status ? QUEUES[status] : found);
        }
        if (method === 'POST' && pathname === '/api/admin/refresh')
            return json({
                refreshed: (body as { ids?: number[] }).ids ?? refreshed
            });
        if (method === 'POST') return new Response(null, { status: 204 });
        return new Response(null, { status: 404 });
    });
}

const gets = () =>
    fetches.calls.filter((c) => c.method === 'GET').map((c) => c.url);
const posts = () =>
    fetches.calls
        .filter((c) => c.method === 'POST')
        .map((c) => [c.url, c.body]);
const pressed = (view: ReturnType<typeof render>) =>
    view.getAllByRole('button', { pressed: true }).map((b) => b.textContent);

describe('Moderation', () => {
    test('opens on the tab in the address, and keeps the tab picked there', async () => {
        server();
        history.replaceState(null, '', '/admin?tab=approved#top');
        const view = render(<Moderation />);
        expect(pressed(view)).toEqual(['Схвалені']);
        await view.findByText('List 2');
        expect(gets()).toEqual(['/api/admin/lists?status=approved']);

        const before = history.length;
        fireEvent.click(view.getByRole('button', { name: 'Відхилені' }));
        expect(location.search + location.hash).toBe('?tab=rejected#top');
        await view.findByText('Тут порожньо.');

        // the first tab is the page itself, without the parameter; replaced, so back leaves the page
        fireEvent.click(view.getByRole('button', { name: 'На перевірці' }));
        expect(location.search + location.hash).toBe('#top');
        expect(history.length).toBe(before);
        await view.findByText('List 1');
    });

    test('an unknown tab in the address opens the first', async () => {
        server();
        history.replaceState(null, '', '/admin?tab=nope');
        const view = render(<Moderation />);
        expect(pressed(view)).toEqual(['На перевірці']);
        await view.findByText('List 1');
    });

    test('a search finds lists across the tabs instead of the queue', async () => {
        server({ found: [list(9, 'rejected')] });
        const view = render(<Moderation />);
        await view.findByText('List 1');

        fireEvent.change(view.getByLabelText('Пошук списків'), {
            target: { value: '  @trader ' }
        });
        await view.findByText('List 9');
        expect(gets().at(-1)).toBe('/api/admin/lists?q=%40trader');
        expect(view.queryByText('List 1')).toBeNull();
        // no tab is the one shown
        expect(view.queryAllByRole('button', { pressed: true })).toEqual([]);
    });

    test('a search waits for the typing to stop', async () => {
        server();
        const view = render(<Moderation />);
        await view.findByText('List 1');
        const field = view.getByLabelText('Пошук списків');
        for (const text of ['s', 'so', 'sol'])
            fireEvent.change(field, { target: { value: text } });
        await waitFor(() =>
            expect(gets().at(-1)).toBe('/api/admin/lists?q=sol')
        );
        expect(gets()).toEqual([
            '/api/admin/lists?status=pending',
            '/api/admin/lists?q=sol'
        ]);
        await view.findByText('Нічого не знайдено.');
    });

    test('approving a list sends it, then loads the tab again', async () => {
        server();
        const view = render(<Moderation />);
        await view.findByText('List 1');
        await act(async () =>
            fireEvent.click(view.getByRole('button', { name: 'Схвалити' }))
        );
        expect(posts()).toEqual([
            ['/api/admin/lists/1', { status: 'approved' }]
        ]);
        await waitFor(() => expect(gets()).toHaveLength(2));
    });

    test('ticked approved lists are refreshed together, and the ticks clear after', async () => {
        server();
        history.replaceState(null, '', '/admin?tab=approved');
        const view = render(<Moderation />);
        await view.findByText('List 2');
        const refreshTicked = () =>
            view.getByRole('button', {
                name: /Оновити вибрані/
            }) as HTMLButtonElement;
        expect(refreshTicked().disabled).toBe(true);

        const boxes = view.getAllByRole('checkbox', {
            name: 'Вибрати для оновлення'
        }) as HTMLInputElement[];
        fireEvent.click(boxes[0]!);
        fireEvent.click(boxes[1]!);
        expect(refreshTicked().textContent).toBe('Оновити вибрані (2)');

        await act(async () => fireEvent.click(refreshTicked()));
        expect(posts()).toEqual([['/api/admin/refresh', { ids: [2, 3] }]]);
        await view.findByText(/Поставлено в чергу на оновлення: 2 списки/);
        await waitFor(() => expect(refreshTicked().disabled).toBe(true));
    });

    test('"refresh all" asks for every approved list, and says when none could be queued', async () => {
        server({ refreshed: [] });
        history.replaceState(null, '', '/admin?tab=approved');
        const view = render(<Moderation />);
        await view.findByText('List 2');
        await act(async () =>
            fireEvent.click(view.getByRole('button', { name: 'Оновити всі' }))
        );
        expect(posts()).toEqual([['/api/admin/refresh', { all: true }]]);
        await view.findByText(/Немає списків, які можна оновити/);
    });

    test('a ban asks first, and is not sent when the moderator says no', async () => {
        server();
        const view = render(<Moderation />);
        await view.findByText('List 1');
        const ban = view.getByRole('button', { name: 'Заблокувати' });

        confirmBan.mockImplementation(() => false);
        fireEvent.click(ban);
        expect(confirmBan.mock.calls[0]![0]).toContain('@trader');
        expect(posts()).toEqual([]);

        confirmBan.mockImplementation(() => true);
        await act(async () => fireEvent.click(ban));
        expect(posts()).toEqual([['/api/admin/users/7', { banned: true }]]);
    });

    test('the statistics tab loads its own, and has no search box', async () => {
        fetches.respond(() =>
            json({
                days: 30,
                searches: 0,
                cards: 0,
                clicks: 0,
                popular: [],
                unstocked: [],
                daily: [{ day: '2026-12-14', searches: 0, clicks: 0 }]
            })
        );
        history.replaceState(null, '', '/admin?tab=stats');
        const view = render(<Moderation />);
        expect(pressed(view)).toContain('Статистика');
        await view.findByText('Пошуків ще немає.');
        expect(view.queryByRole('searchbox')).toBeNull();
        expect(gets()).toEqual(['/api/admin/stats?days=30']);
    });

    test('a failed load says the server could not be reached', async () => {
        fetches.respond(() => new Response(null, { status: 500 }));
        const view = render(<Moderation />);
        expect((await view.findByRole('alert')).textContent).toContain(
            'Не вдалося зв’язатися із сервером'
        );
    });

    test("a slow answer for a tab left behind doesn't show over the current one", async () => {
        let answerPending!: () => void;
        fetches.respond(({ url }) => {
            if (url.endsWith('status=pending'))
                return new Promise<Response>(
                    (resolve) =>
                        (answerPending = () => resolve(json(QUEUES.pending)))
                );
            return json(QUEUES.approved);
        });
        const view = render(<Moderation />);
        fireEvent.click(view.getByRole('button', { name: 'Схвалені' }));
        await view.findByText('List 2');
        await act(async () => answerPending());
        expect(view.queryByText('List 1')).toBeNull();
        expect(view.getByText('List 2')).toBeTruthy();
    });
});
