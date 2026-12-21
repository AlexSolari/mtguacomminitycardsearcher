// Shared by the route tests (lists, admin, watches): requests signed in as a chosen user, the auth that
// reads them back, and the three users they start with.
import type { SessionAuth } from '@/server/auth/signed-in';
import type { User, UserStore } from '@/server/auth/user-store';

export const BASE = 'https://cards.example';

// A request signed in as `user` (the x-user header), or anonymous; a body goes as JSON unless it's a string.
export const request = (
    path: string,
    user: User | null,
    init: { method?: string; body?: unknown; type?: string } = {}
) =>
    new Request(new URL(path, BASE), {
        method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
        headers: {
            ...(user && { 'x-user': String(user.id) }),
            ...(init.body !== undefined && {
                'content-type': init.type ?? 'application/json'
            })
        },
        body:
            init.body === undefined
                ? undefined
                : typeof init.body === 'string'
                  ? init.body
                  : JSON.stringify(init.body)
    });

// The signed-in user is whoever x-user names, unless they're banned; `isAdmin` says which one is the moderator.
export const xUserAuth = (
    users: UserStore,
    isAdmin: (user: Omit<User, 'username'>) => boolean
): SessionAuth => ({
    currentUser: (req) => {
        const user = users.get(Number(req.headers.get('x-user')));
        return user && !user.banned ? user : null;
    },
    isAdmin
});

// alice, bob and a moderator, in that order of Telegram id.
export function seedUsers(users: UserStore) {
    const login = (telegramId: number, username: string) =>
        users.login(
            { telegramId, username, displayName: username.toUpperCase() },
            0
        );
    return {
        alice: login(1, 'alice'),
        bob: login(2, 'bob'),
        mod: login(3, 'mod')
    };
}
