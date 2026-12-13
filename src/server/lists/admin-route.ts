import type {
    ListStatus,
    ModeratedList,
    ModeratedSeller
} from '@/shared/account';
import { MAX_SEARCH_RESULTS } from '@/shared/account';
import type { ListStore, ReviewedList } from '@/server/lists/list-store';
import type { SellerRow, User, UserStore } from '@/server/auth/user-store';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { LIST_SOURCES, parseListLink } from '@/server/lists/list-link';
import { MAX_LISTS_PER_USER, myList } from '@/server/lists/lists-route';
import { logger } from '@/server/observability/logger';
import {
    error,
    noContent,
    noStore,
    rowId,
    searchQuery
} from '@/server/http/json-route';
import { readJson, SMALL_BODY_BYTES } from '@/server/http/read-body';
import { userMatcher } from '@/server/auth/user-matcher';

// Moderation of traders' lists and of the traders themselves:
//   GET    /api/admin/lists?status=…     → ModeratedList[] (pending by default)
//   GET    /api/admin/lists?q=…          → ModeratedList[]: lists in any state, by seller, title or link
//   GET    /api/admin/sellers?q=…        → ModeratedSeller[]: every user, or those matching by name or @username
//   POST   /api/admin/lists/:id {status} → 204; approving reads the list at once (`onDue`)
//   POST   /api/admin/refresh {ids}|{all: true} → {refreshed: number[]}: approved lists read again now (`onDue`)
//   POST   /api/admin/users/:id {banned} → 204
//   DELETE /api/admin/users/:id          → 204: only a user made from a chat post, who hasn't signed in (ADR 0015)
// All need a moderator's session. Writes take JSON only, as in lists-route.ts.

const STATUSES = new Set<ListStatus>(['pending', 'approved', 'rejected']);

// A moderator's search gives at most MAX_SEARCH_RESULTS lists (newest first) or sellers (most recently signed in
// first).

const lower = (text: string) => text.toLocaleLowerCase('uk');

// Whether a list matches a moderator's search: a pasted link finds its list however it's spelled
// (parseListLink); "@name" finds the seller's lists; anything else is a piece of the seller's username or name,
// the list's title or its link.
function listMatcher(query: string) {
    const link = parseListLink(query);
    if (link)
        return (l: ReviewedList) =>
            l.source === link.source && l.ref === link.ref;
    const seller = userMatcher(query);
    if (query.startsWith('@')) return seller;
    const needle = lower(query);
    return (l: ReviewedList) =>
        seller(l) ||
        [l.title, LIST_SOURCES[l.source].link(l.ref)].some(
            (f) => f !== null && lower(f).includes(needle)
        );
}

const moderatedSeller = (
    s: SellerRow,
    isAdmin: (user: User) => boolean
): ModeratedSeller => ({
    id: s.id,
    username: s.username,
    displayName: s.displayName,
    banned: s.banned,
    admin: isAdmin(s),
    usdRate: s.usdRate,
    createdAt: s.createdAt,
    lastLoginAt: s.lastLoginAt,
    joined: s.joinedAt !== null,
    lists: { pending: s.pending, approved: s.approved, rejected: s.rejected },
    watches: s.watches
});

const moderatedList = (l: ReviewedList): ModeratedList => ({
    ...myList(l),
    reviewedAt: l.reviewedAt,
    owner: {
        id: l.userId,
        username: l.username,
        displayName: l.displayName,
        banned: l.banned,
        joined: l.joined,
        usdRate: l.ownerUsdRate
    }
});

export function adminHandlers(
    lists: ListStore,
    users: UserStore,
    auth: SessionAuth,
    hooks: {
        // lists that just became due (approved, or refreshed by a moderator); the refresher reads them at once
        onDue?: (listIds: number[]) => void;
    } = {},
    now = () => Date.now()
) {
    const signedIn = sessionGuard(auth);
    const onDue = hooks.onDue ?? (() => {});

    return {
        queue: signedIn((_user, req) => {
            const query = searchQuery(req);
            if (query) {
                const body: ModeratedList[] = lists
                    .withStatus()
                    .filter(listMatcher(query))
                    .slice(0, MAX_SEARCH_RESULTS)
                    .map(moderatedList);
                return Response.json(body, { headers: noStore });
            }
            const status =
                new URL(req.url).searchParams.get('status') ?? 'pending';
            if (!STATUSES.has(status as ListStatus))
                return error('Unknown status', 400);
            const body: ModeratedList[] = lists
                .withStatus(status as ListStatus)
                .map(moderatedList);
            return Response.json(body, { headers: noStore });
        }, true),

        review: signedIn(async (user, req, id: string) => {
            const listId = rowId(id);
            const status = (await readJson(req, SMALL_BODY_BYTES))?.status;
            if (status !== 'approved' && status !== 'rejected')
                return error('Unknown status', 400);
            if (!listId || !lists.review(listId, status, now()))
                return error('Not found', 404);
            logger.info('list reviewed', {
                list: listId,
                status,
                moderator: user.id
            });
            if (status === 'approved') onDue([listId]);
            return noContent();
        }, true),

        refresh: signedIn(async (user, req) => {
            const body = await readJson(req, SMALL_BODY_BYTES);
            const ids = body?.ids;
            const which =
                body?.all === true
                    ? 'all'
                    : Array.isArray(ids) &&
                        ids.length > 0 &&
                        ids.every((id) => rowId(String(id)) === id)
                      ? (ids as number[])
                      : null;
            if (!which) return error('Bad request', 400);
            const refreshed = lists.refreshNow(which, now());
            logger.info('lists refresh requested', {
                lists: refreshed.length,
                all: which === 'all',
                moderator: user.id
            });
            if (refreshed.length > 0) onDue(refreshed);
            return Response.json({ refreshed });
        }, true),

        sellers: signedIn((_user, req) => {
            const query = searchQuery(req);
            const body: ModeratedSeller[] = users
                .sellers()
                .filter(query ? userMatcher(query) : () => true)
                .slice(0, MAX_SEARCH_RESULTS)
                .map((s) => moderatedSeller(s, auth.isAdmin));
            return Response.json(body, { headers: noStore });
        }, true),

        ban: signedIn(async (user, req, id: string) => {
            const userId = rowId(id);
            const banned = (await readJson(req, SMALL_BODY_BYTES))?.banned;
            if (typeof banned !== 'boolean') return error('Bad request', 400);
            const target = userId ? users.get(userId) : null;
            if (!target) return error('Not found', 404);
            if (auth.isAdmin(target))
                return error('Moderators cannot be banned', 400);
            users.setBanned(target.id, banned);
            logger.info(banned ? 'user banned' : 'user unbanned', {
                user: target.id,
                moderator: user.id
            });
            return noContent();
        }, true),

        // Someone made from a chat post asked to be removed: their lists go, and the next import skips them. A user
        // who has signed in deletes their own account.
        removeUser: signedIn((user, _req, id: string) => {
            const userId = rowId(id);
            const target = userId ? users.get(userId) : null;
            if (!target) return error('Not found', 404);
            if (target.joinedAt !== null)
                return error('Only users who never signed in', 400);
            users.remove(target.id, now());
            logger.info('chat user removed', {
                user: target.id,
                moderator: user.id
            });
            return noContent();
        }, true)
    };
}
