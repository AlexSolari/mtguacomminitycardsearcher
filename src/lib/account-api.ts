import { ApiError } from '@/lib/api-error';
import type {
    AuthState,
    ImportedList,
    ListStatus,
    ListsRefreshed,
    ModeratedChannel,
    ModeratedList,
    ModeratedSeller,
    MyList,
    MyLists,
    PickRequest,
    SubmittedLists
} from '@/shared/account';
import type {
    ImportedCards,
    ModeratedWatches,
    MyWatches,
    Watch,
    WatchRequest
} from '@/shared/watches';
import type {
    SearchStats,
    StatsPeriod,
    StatsRows,
    StatsTable
} from '@/shared/stats';

// The account, lists and watches API. A failed request throws ApiError (lib/api-error.ts), whose `code` is the
// server's `error` when it sent one.

async function api<T>(
    path: string,
    init: { method?: string; body?: unknown } = {}
): Promise<T> {
    const res = await fetch(path, {
        method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
        headers:
            init.body === undefined
                ? undefined
                : { 'Content-Type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });
    if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
            error?: unknown;
        } | null;
        throw new ApiError(
            res.status,
            typeof body?.error === 'string' ? body.error : null
        );
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
}

export const fetchAuth = () => api<AuthState>('/api/auth/me');
export const logout = () => api<void>('/api/auth/logout', { method: 'POST' });
// Deletes the account with its lists, and signs out.
export const deleteAccount = () =>
    api<void>('/api/auth/me', { method: 'DELETE' });

export const fetchMyLists = () => api<MyLists>('/api/lists');
// Every list linked in `text`, one link or a whole message. Throws ApiError with `code` 'no-links' when it has none.
export const submitLists = (text: string) =>
    api<SubmittedLists>('/api/lists', { body: { text } });
export const deleteList = (id: number) =>
    api<void>(`/api/lists/${id}`, { method: 'DELETE' });
// exchange rates, UAH per USD; null clears one
export const setDefaultRate = (usdRate: number | null) =>
    api<void>('/api/lists/rate', { body: { usdRate } });
export const setListRate = (id: number, usdRate: number | null) =>
    api<MyList>(`/api/lists/${id}`, { method: 'PATCH', body: { usdRate } });

export const fetchMyWatches = () => api<MyWatches>('/api/watches');
// Adds the card, or sets its price and renews it when it's watched already. Throws ApiError with a WatchError `code`.
export const saveWatch = (watch: WatchRequest) =>
    api<Watch>('/api/watches', { body: watch });
export const deleteWatch = (id: number) =>
    api<void>(`/api/watches/${id}`, { method: 'DELETE' });
// A list's cards, read by the server from its link, to pick which to watch. Throws ApiError with a WatchImportError.
export const importWatchList = (link: string) =>
    api<ImportedCards>('/api/watches/import', { body: { link } });
// A list's cards with their counts, read by the server from its link, for the search's card list; no session needed.
// Throws ApiError with a ListImportError `code`.
export const importList = (link: string) =>
    api<ImportedList>('/api/import-list', { body: { link } });
// A message from the bot, to check it can reach the user. Throws ApiError with a TestMessageError `code`.
export const sendTestMessage = () =>
    api<void>('/api/watches/test', { body: {} });

// the lists in a state; with a query, those it finds by seller, title or link
export const fetchQueue = (status: ListStatus, query = '') =>
    api<ModeratedList[]>(
        `/api/admin/lists?${new URLSearchParams(query ? { status, q: query } : { status })}`
    );
// every seller, or those matching by name or @username
export const fetchSellers = (query: string) =>
    api<ModeratedSeller[]>(
        `/api/admin/sellers?${new URLSearchParams({ q: query })}`
    );
// who watches what; with a query, the users or cards it finds
export const fetchWatchers = (query: string) =>
    api<ModeratedWatches>(
        `/api/admin/watches?${new URLSearchParams({ q: query })}`
    );
// any user's watch, by a moderator
export const removeAnyWatch = (id: number) =>
    api<void>(`/api/admin/watches/${id}`, { method: 'DELETE' });
// lists in any state, by seller, title or link
export const fetchStats = (days: StatsPeriod) =>
    api<SearchStats>(`/api/stats?days=${days}`);
// all of a statistics table's rows, for its Excel download
export const fetchStatsRows = (table: StatsTable, days: StatsPeriod) =>
    api<StatsRows>(`/api/stats/${table}?days=${days}`);

export const reviewList = (id: number, status: 'approved' | 'rejected') =>
    api<void>(`/api/admin/lists/${id}`, { body: { status } });
// `ids` of approved lists, or every approved list
export const refreshLists = (ids: number[] | 'all') =>
    api<ListsRefreshed>('/api/admin/refresh', {
        body: ids === 'all' ? { all: true } : { ids }
    });
// sale channels, with their unclear posts (ADR 0020)
export const fetchChannels = () =>
    api<ModeratedChannel[]>('/api/admin/channels');
export const reviewChannel = (
    username: string,
    status: 'approved' | 'rejected'
) => api<void>(`/api/admin/channels/${username}`, { body: { status } });
// The card an unclear post offers, which later loads keep. Throws ApiError with a PickError `code`.
export const pickCard = (pick: PickRequest) =>
    api<void>('/api/admin/channel-picks', { body: pick });
export const unpickCard = (post: string, caption: string) =>
    api<void>('/api/admin/channel-picks', {
        method: 'DELETE',
        body: { post, caption }
    });
export const setBanned = (userId: number, banned: boolean) =>
    api<void>(`/api/admin/users/${userId}`, { body: { banned } });
// Only a user made from a chat post, who hasn't signed in (ADR 0015)
export const removeChatUser = (userId: number) =>
    api<void>(`/api/admin/users/${userId}`, { method: 'DELETE' });
