// Shared by the lists and admin route tests. setUpRoutes (call it in a beforeEach) opens a fresh database with
// three users, alice, bob and a moderator, and both route sets over it; requests are signed in as whoever a test
// says. setUpRoutes reassigns the bindings below, and importers always see the current ones.
import type { ModeratedList, MyLists, SubmittedLists } from '@/shared/account';
import { ListStore } from '@/server/lists/list-store';
import { UserStore, type User } from '@/server/auth/user-store';
import { listsHandlers } from '@/server/lists/lists-route';
import { adminHandlers } from '@/server/lists/admin-route';
import { BASE, request, seedUsers, xUserAuth } from '../route-requests';
import { openTestDatabase } from '../test-database';

// the route tests import these from here
export { BASE, request };

export const GOLDFISH = 'https://www.mtggoldfish.com/deck/6906342#paper';
export const MANABOX = 'https://manabox.app/decks/Qsjv6XwMQ_SynKoo3V-epw';

export let users: UserStore;
export let lists: ListStore;
export let alice: User;
export let bob: User;
export let mod: User;
// what the routes passed to their hooks: lists due for reading, and submissions the moderators are told of
export let due: number[];
export let submitted: { user: number; lists: number[]; pending: number }[];
export let routes: ReturnType<typeof listsHandlers> &
    ReturnType<typeof adminHandlers>;

export function setUpRoutes() {
    const db = openTestDatabase();
    users = new UserStore(db);
    lists = new ListStore(db);
    ({ alice, bob, mod } = seedUsers(users));
    due = [];
    submitted = [];
    // the signed-in user is whoever the test says (x-user), unless they're banned
    const auth = xUserAuth(users, (user) => user.id === mod.id);
    routes = {
        ...listsHandlers(
            lists,
            users,
            auth,
            {
                onSubmitted: (user, added, pending) =>
                    submitted.push({
                        user: user.id,
                        lists: added.map((l) => l.id),
                        pending
                    })
            },
            () => 1000
        ),
        ...adminHandlers(
            lists,
            users,
            auth,
            { onDue: (ids) => due.push(...ids) },
            () => 1000
        )
    };
}

export const submit = (user: User | null, text: unknown) =>
    routes.submit(request('/api/lists', user, { body: { text } }));
export const add = async (user: User, link: string) =>
    ((await (await submit(user, link)).json()) as SubmittedLists).added[0]!;
export const mine = async (user: User) =>
    (await (await routes.mine(request('/api/lists', user))).json()) as MyLists;
export const queue = async (status?: string) =>
    (await (
        await routes.queue(
            request(`/api/admin/lists${status ? `?status=${status}` : ''}`, mod)
        )
    ).json()) as ModeratedList[];
export const review = (id: number | string, status: unknown, user = mod) =>
    routes.review(
        request(`/api/admin/lists/${id}`, user, { body: { status } }),
        String(id)
    );
export const ban = (id: number | string, banned: unknown, user = mod) =>
    routes.ban(
        request(`/api/admin/users/${id}`, user, { body: { banned } }),
        String(id)
    );

export const goldfish = (id: number) =>
    `https://www.mtggoldfish.com/deck/${id}`;
// a trader's post, the way they share their lists in Telegram groups
export const post = (...ids: number[]) =>
    ids.map((id) => `🔥 Список №${id}\n${goldfish(id)}#paper🔥`).join('\n\n');
