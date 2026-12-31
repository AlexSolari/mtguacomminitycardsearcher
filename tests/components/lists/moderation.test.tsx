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
import type {
    ListStatus,
    ModeratedList,
    ModeratedSeller
} from '@/shared/account';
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
    owner = { id: 7, username: 'trader', banned: false },
    over: Partial<ModeratedList> = {}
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
    expired: false,
    ...over,
    owner: { ...owner, displayName: 'Trader', joined: true, usdRate: null }
});

const QUEUES: Record<ListStatus, ModeratedList[]> = {
    pending: [list(1, 'pending')],
    approved: [list(2, 'approved'), list(3, 'approved')],
    rejected: []
};

const seller: ModeratedSeller = {
    id: 7,
    username: 'trader',
    displayName: 'Trader',
    banned: false,
    admin: false,
    usdRate: null,
    createdAt: 0,
    lastLoginAt: 0,
    joined: true,
    lists: { pending: 0, approved: 2, rejected: 0 },
    watches: 0
};

// The admin API: each queue from `queues`, a search finds `found` (whatever the state), the users are `seller`, and
// every action succeeds (`refreshed` lists the ids a refresh queued).
function server({
    found = [] as ModeratedList[],
    refreshed = [2, 3],
    queues = QUEUES
} = {}) {
    fetches.respond(({ method, url, body }: FetchCall) => {
        const { pathname, searchParams } = new URL(url, 'http://localhost');
        if (method === 'GET' && pathname === '/api/admin/lists') {
            const status = searchParams.get('status') as ListStatus;
            return json(searchParams.has('q') ? found : queues[status]);
        }
        if (method === 'GET' && pathname === '/api/admin/sellers')
            return json([seller]);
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
    test('a list whose post is too old says why it isn’t in search, unless it was rejected', async () => {
        const old = (id: number, status: ListStatus) =>
            list(id, status, undefined, { expired: true });
        server({
            queues: {
                pending: [old(1, 'pending'), list(2, 'pending')],
                approved: [],
                rejected: [old(3, 'rejected')]
            }
        });
        history.replaceState(null, '', '/admin');
        const view = render(<Moderation />);
        await view.findByText('List 1');
        expect(view.getAllByText(/старший за 30 днів/)).toHaveLength(1);
        fireEvent.click(view.getByRole('button', { name: 'Відхилені' }));
        await view.findByText('List 3');
        expect(view.queryByText(/старший за/)).toBeNull();
    });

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

    test("a search narrows the tab's lists, and carries over to the other tabs of lists", async () => {
        server({ found: [list(9, 'pending')] });
        const view = render(<Moderation />);
        await view.findByText('List 1');

        fireEvent.change(view.getByLabelText('Пошук списків'), {
            target: { value: '  @trader ' }
        });
        await view.findByText('List 9');
        expect(gets().at(-1)).toBe(
            '/api/admin/lists?status=pending&q=%40trader'
        );
        expect(view.queryByText('List 1')).toBeNull();
        expect(pressed(view)).toEqual(['На перевірці']);

        fireEvent.click(view.getByRole('button', { name: 'Відхилені' }));
        await waitFor(() =>
            expect(gets().at(-1)).toBe(
                '/api/admin/lists?status=rejected&q=%40trader'
            )
        );
        expect(
            (view.getByLabelText('Пошук списків') as HTMLInputElement).value
        ).toBe('  @trader ');

        // the users' search is another search
        fireEvent.click(view.getByRole('button', { name: 'Користувачі' }));
        expect(
            (view.getByLabelText('Пошук користувачів') as HTMLInputElement)
                .value
        ).toBe('');
    });

    test("a user's lists open on the first tab they have lists on, searched by their @username", async () => {
        server({ found: [list(2, 'approved')] });
        history.replaceState(null, '', '/admin?tab=sellers');
        const view = render(<Moderation />);
        const showLists = await view.findByRole('button', {
            name: 'Показати списки'
        });
        // the user's database id shows beside their name
        expect(view.getByTitle('ID користувача').textContent).toBe('#7');
        fireEvent.click(showLists);
        await view.findByText('List 2');
        expect(pressed(view)).toEqual(['Схвалені']);
        expect(gets().at(-1)).toBe(
            '/api/admin/lists?status=approved&q=%40trader'
        );
    });

    test('a search waits for the typing to stop', async () => {
        server();
        const view = render(<Moderation />);
        await view.findByText('List 1');
        const field = view.getByLabelText('Пошук списків');
        for (const text of ['s', 'so', 'sol'])
            fireEvent.change(field, { target: { value: text } });
        await waitFor(() =>
            expect(gets().at(-1)).toBe('/api/admin/lists?status=pending&q=sol')
        );
        expect(gets()).toEqual([
            '/api/admin/lists?status=pending',
            '/api/admin/lists?status=pending&q=sol'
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

    describe("the approved tab's filters", () => {
        const approved = [
            list(2, 'approved', undefined, { fetchedAt: 100, cardCount: 5 }),
            list(3, 'approved', undefined, {
                lastError: 'not-found',
                fetchedAt: 50,
                cardCount: 30
            }),
            list(4, 'approved', undefined, {
                lastError: 'unavailable',
                source: 'manabox'
            })
        ];
        const shownTitles = (view: ReturnType<typeof render>) =>
            view
                .getAllByRole('link', { name: /^List / })
                .map((a) => a.textContent);
        const chip = (view: ReturnType<typeof render>, name: RegExp) =>
            view.getByRole('button', { name });

        test('narrow the lists, with how many each fits, and stay in the address', async () => {
            server({ queues: { ...QUEUES, approved } });
            history.replaceState(null, '', '/admin?tab=approved');
            const view = render(<Moderation />);
            await view.findByText('List 2');

            // a filter that fits nothing isn't offered; the error kinds only under "error"
            expect(chip(view, /Помилка оновлення/).textContent).toBe(
                'Помилка оновлення2'
            );
            expect(view.queryByRole('button', { name: /Порожні/ })).toBeNull();
            expect(
                view.queryByRole('button', { name: /Немає за посиланням/ })
            ).toBeNull();

            fireEvent.click(chip(view, /Помилка оновлення/));
            expect(shownTitles(view)).toEqual(['List 3', 'List 4']);
            expect(view.getByText('Показано 2 з 3')).toBeTruthy();
            fireEvent.click(chip(view, /Немає за посиланням/));
            expect(shownTitles(view)).toEqual(['List 3']);
            expect(location.search).toBe(
                '?tab=approved&f=error%2Cerror-not-found'
            );
            // refreshing every list isn't offered over a narrowed view
            expect(
                view.queryByRole('button', { name: 'Оновити всі' })
            ).toBeNull();

            fireEvent.change(view.getByLabelText('Сортувати:'), {
                target: { value: 'largest' }
            });
            expect(location.search).toBe(
                '?tab=approved&f=error%2Cerror-not-found&sort=largest'
            );

            fireEvent.click(
                view.getByRole('button', { name: 'Скинути фільтри' })
            );
            expect(shownTitles(view)).toEqual(['List 3', 'List 2', 'List 4']);
            expect(location.search).toBe('?tab=approved&sort=largest');

            // another tab drops them
            fireEvent.click(view.getByRole('button', { name: 'На перевірці' }));
            expect(location.search).toBe('');
        });

        test('open as the address says', async () => {
            server({ queues: { ...QUEUES, approved } });
            history.replaceState(
                null,
                '',
                '/admin?tab=approved&f=manabox&sort=stale'
            );
            const view = render(<Moderation />);
            await view.findByText('List 4');
            expect(shownTitles(view)).toEqual(['List 4']);
            expect(
                (view.getByLabelText('Сортувати:') as HTMLSelectElement).value
            ).toBe('stale');
        });

        test('"select all shown" ticks only the lists the filters leave, and only those are refreshed', async () => {
            server({ queues: { ...QUEUES, approved } });
            history.replaceState(null, '', '/admin?tab=approved');
            const view = render(<Moderation />);
            await view.findByText('List 2');

            // a tick on a list a filter then hides doesn't count
            fireEvent.click(
                view.getAllByRole('checkbox', {
                    name: 'Вибрати для оновлення'
                })[0]!
            );
            fireEvent.click(chip(view, /Помилка оновлення/));
            expect(
                view.getByRole('button', { name: /Оновити вибрані/ })
                    .textContent
            ).toBe('Оновити вибрані');

            fireEvent.click(
                view.getByRole('button', { name: 'Вибрати всі показані' })
            );
            const refreshTicked = view.getByRole('button', {
                name: /Оновити вибрані/
            });
            expect(refreshTicked.textContent).toBe('Оновити вибрані (2)');
            await act(async () => fireEvent.click(refreshTicked));
            expect(posts()).toEqual([['/api/admin/refresh', { ids: [3, 4] }]]);
        });

        test('"select all shown" clears the ticks when all are ticked', async () => {
            server();
            history.replaceState(null, '', '/admin?tab=approved');
            const view = render(<Moderation />);
            await view.findByText('List 2');
            fireEvent.click(
                view.getByRole('button', { name: 'Вибрати всі показані' })
            );
            fireEvent.click(view.getByRole('button', { name: 'Зняти вибір' }));
            const boxes = view.getAllByRole('checkbox', {
                name: 'Вибрати для оновлення'
            }) as HTMLInputElement[];
            expect(boxes.map((b) => b.checked)).toEqual([false, false]);
        });

        test('say when the filters leave nothing', async () => {
            server({ queues: { ...QUEUES, approved } });
            history.replaceState(null, '', '/admin?tab=approved&f=chat');
            const view = render(<Moderation />);
            await view.findByText('Жоден список не підходить під фільтри.');
            // still offered, being on
            expect(chip(view, /З чату/).getAttribute('aria-pressed')).toBe(
                'true'
            );
        });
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
