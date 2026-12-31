import {
    MAX_NEXT_LENGTH,
    type AuthState,
    type LoginFailure
} from '@/shared/account';
import type { User, UserStore } from '@/server/auth/user-store';
import { logger } from '@/server/observability/logger';
import { RateLimiter, type Bucket } from '@/server/http/rate-limiter';
import { error, noStore } from '@/server/http/json-route';
import type { TelegramLogin } from '@/server/auth/telegram-login';
import { codeChallenge, randomToken, tokenHash } from '@/server/auth/tokens';

// Sign-in with Telegram and the session it starts:
//   GET  /api/auth/login[?next=/watches…]  → Telegram's sign-in page
//   GET  /api/auth/callback  ← Telegram sends the user back here; starts the session, then on to `next` (see
//                              returnPage), else LISTS_PAGE
//   GET    /api/auth/me      → { user, loginEnabled }
//   DELETE /api/auth/me      deletes the account, with its lists and watches
//   POST   /api/auth/logout
// The session is a random token in an HttpOnly cookie; the database keeps only its hash. Only signed-in users
// get a cookie: it's strictly necessary, so it needs no consent banner (anonymous visitors still get none).

export const SESSION_COOKIE = 'session';
export const SESSION_MS = 30 * 24 * 60 * 60_000;
// The sign-in in progress: its state and PKCE verifier, for the callback, and the page to return to when it isn't
// LISTS_PAGE. Scoped to /api/auth and short-lived.
export const LOGIN_COOKIE = 'tg_login';
const LOGIN_MS = 10 * 60_000;

// Where the user lands after signing in (the "Мої списки" page), with `?login=<reason>` when it failed.
export const LISTS_PAGE = '/lists';
// The search page: signing in from its results returns to them, its query (the cards) and all.
const SEARCH_PAGE = '/';
// The pages a sign-in may return to instead (`next`): buyers sign in on /watches, anyone from the search's
// results. Only these, so a link to our sign-in can't send anyone on to another site.
const RETURN_PAGES = new Set([LISTS_PAGE, '/watches', '/stats', SEARCH_PAGE]);
const SITE = 'https://site.invalid'; // a base for parsing paths; never requested

// `next` as one of RETURN_PAGES with its query, else null.
export function returnPage(next: string | null): string | null {
    if (!next || next.length > MAX_NEXT_LENGTH || !next.startsWith('/'))
        return null;
    const url = URL.parse(next, SITE); // null when it doesn't parse ("//[")
    return url?.origin === SITE && RETURN_PAGES.has(url.pathname)
        ? url.pathname + url.search
        : null;
}

// Sign-ins one client may complete over time (see RateLimiter). Each callback costs a token exchange with Telegram,
// through one shared client and its queue, and a request that gets that far is easy to forge (any cookie of the
// form `a.b` and any code). Without a limit, a flood would fill the queue and real sign-ins would fail. A person
// signs in a few times a day.
export const SIGN_IN_BUCKETS: Bucket[] = [
    { capacity: 5, refillMs: 60_000 },
    { capacity: 20, refillMs: 3_600_000 }
];

export function readCookie(req: Request, name: string): string | null {
    for (const part of req.headers.get('cookie')?.split(';') ?? []) {
        const at = part.indexOf('=');
        if (at > 0 && part.slice(0, at).trim() === name)
            return part.slice(at + 1).trim();
    }
    return null;
}

const cookie = (name: string, value: string, path: string, maxAgeMs: number) =>
    `${name}=${value}; Path=${path}; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; Secure; SameSite=Lax`;

const redirect = (location: string, ...cookies: string[]) => {
    const headers = new Headers({ Location: location, ...noStore });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(null, { status: 302, headers });
};

export function adminIds(
    env: Record<string, string | undefined> = process.env
) {
    return new Set(
        (env.ADMIN_TELEGRAM_IDS ?? '')
            .split(',')
            .map((id) => Number(id.trim()))
            .filter((id) => Number.isSafeInteger(id) && id > 0)
    );
}

// `telegram` is null when sign-in isn't configured (no bot): the routes still answer, as "signed out".
export function authHandlers(
    users: UserStore,
    telegram: TelegramLogin | null,
    admins: Set<number>,
    now = () => Date.now(),
    signIns = new RateLimiter(SIGN_IN_BUCKETS, now)
) {
    const currentUser = (req: Request): User | null => {
        const token = readCookie(req, SESSION_COOKIE);
        return token ? users.sessionUser(tokenHash(token), now()) : null;
    };
    const isAdmin = (user: Omit<User, 'username'>) =>
        admins.has(user.telegramId);
    const clearLogin = cookie(LOGIN_COOKIE, '', '/api/auth', 0);
    // the answer to signing out and to deleting the account: the session cookie, cleared
    const signedOut = () =>
        new Response(null, {
            status: 204,
            headers: { 'Set-Cookie': cookie(SESSION_COOKIE, '', '/', 0) }
        });

    return {
        currentUser,
        isAdmin,

        // `req`'s `?next=` is the page to come back to (see returnPage), kept in the login cookie.
        login(req?: Request): Response {
            if (!telegram) return error('Sign-in is not configured', 503);
            const state = randomToken(16);
            const verifier = randomToken();
            const next = returnPage(
                req ? new URL(req.url).searchParams.get('next') : null
            );
            // base64url, like the tokens, so the cookie needs no escaping and splits on its dots
            const parts = [state, verifier];
            if (next) parts.push(Buffer.from(next).toString('base64url'));
            return redirect(
                telegram.authorizeUrl(state, codeChallenge(verifier)),
                cookie(LOGIN_COOKIE, parts.join('.'), '/api/auth', LOGIN_MS)
            );
        },

        // The code is exchanged with the verifier from this browser's login cookie, so a code from a sign-in this
        // browser didn't start (a forged link) can't be used. Telegram's docs don't promise `state` comes back,
        // so it's checked only when it does. `client` is the caller (clientKey), for SIGN_IN_BUCKETS.
        async callback(req: Request, client: string): Promise<Response> {
            const params = new URL(req.url).searchParams;
            const [state, verifier, next] = (
                readCookie(req, LOGIN_COOKIE) ?? ''
            ).split('.');
            const page =
                returnPage(
                    next ? Buffer.from(next, 'base64url').toString() : null
                ) ?? LISTS_PAGE;
            // back to the page the sign-in started on, with `?login=<reason>` in place of its query; the search keeps
            // its query, the cards searched, so the results come back too
            const fail = (reason: LoginFailure) => {
                const url = new URL(page, SITE);
                if (url.pathname !== SEARCH_PAGE) url.search = '';
                url.searchParams.set('login', reason);
                return redirect(url.pathname + url.search, clearLogin);
            };
            const code = params.get('code');
            if (!telegram || !code) return fail('cancelled');
            const returned = params.get('state');
            if (
                !state ||
                !verifier ||
                (returned !== null && returned !== state)
            )
                return fail('expired');
            // just before the request to Telegram: the checks above cost nothing
            const taken = signIns.take(client);
            if (!taken.ok) {
                // the client is the IP, so it's not logged (see AGENTS.md)
                logger.warn('sign-in refused', {
                    retryAfter: Math.ceil(taken.retryAfterMs / 1000)
                });
                return fail('busy');
            }

            let identity;
            try {
                identity = await telegram.identify(code, verifier, now());
            } catch (error) {
                logger.warn('telegram sign-in failed', { error });
                return fail('failed');
            }
            if (!identity.username) return fail('no-username');

            const user = users.login(
                { ...identity, username: identity.username },
                now()
            );
            if (user.banned) {
                logger.info('banned user turned away', { user: user.id });
                return fail('banned');
            }
            const token = randomToken();
            users.purgeSessions(now());
            users.startSession(tokenHash(token), user.id, now() + SESSION_MS);
            logger.info('user signed in', { user: user.id });
            return redirect(
                page,
                clearLogin,
                cookie(SESSION_COOKIE, token, '/', SESSION_MS)
            );
        },

        me(req: Request): Response {
            const user = currentUser(req);
            const state: AuthState = {
                user: user && {
                    username: user.username,
                    displayName: user.displayName,
                    photoUrl: user.photoUrl,
                    admin: isAdmin(user)
                },
                loginEnabled: telegram !== null
            };
            return Response.json(state, { headers: noStore });
        },

        logout(req: Request): Response {
            const token = readCookie(req, SESSION_COOKIE);
            if (token) users.endSession(tokenHash(token));
            return signedOut();
        },

        // Everything stored about the user goes: their sessions, lists, the lists' cards and their watches go with
        // them (the tables' ON DELETE CASCADE). Signing in again starts a new account.
        deleteAccount(req: Request): Response {
            const user = currentUser(req);
            if (!user) return error('Not signed in', 401);
            users.remove(user.id);
            logger.info('account deleted', { user: user.id });
            return signedOut();
        }
    };
}
