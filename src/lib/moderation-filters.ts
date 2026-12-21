// The filters and sort of /admin's approved lists. Browser-only, pure: they narrow what the tab loaded and never
// ask the server again.
import type {
    ListRefreshError,
    ListSource,
    ModeratedList
} from '@/shared/account';

const ERRORS: ListRefreshError[] = [
    'not-found',
    'unreadable',
    'too-large',
    'unavailable'
];
const SOURCES: ListSource[] = ['mtggoldfish', 'manabox', 'moxfield'];

export type ListFilter =
    | 'error'
    | `error-${ListRefreshError}`
    | 'unread'
    | 'empty'
    | ListSource
    | 'chat'
    | 'owner-added'
    | 'not-joined'
    | 'banned'
    | 'no-rate';

const PASSES: Record<ListFilter, (l: ModeratedList) => boolean> = {
    error: (l) => l.lastError !== null,
    ...(Object.fromEntries(
        ERRORS.map((e) => [
            `error-${e}`,
            (l: ModeratedList) => l.lastError === e
        ])
    ) as Record<`error-${ListRefreshError}`, (l: ModeratedList) => boolean>),
    unread: (l) => l.fetchedAt === null,
    empty: (l) => l.fetchedAt !== null && l.cardCount === 0,
    ...(Object.fromEntries(
        SOURCES.map((s) => [s, (l: ModeratedList) => l.source === s])
    ) as Record<ListSource, (l: ModeratedList) => boolean>),
    chat: (l) => l.post !== null,
    'owner-added': (l) => l.post === null,
    'not-joined': (l) => !l.owner.joined,
    banned: (l) => l.owner.banned,
    // the rate its prices show at: the list's own, else its seller's
    'no-rate': (l) => (l.usdRate ?? l.owner.usdRate) === null
};

// Filters in one group are alternatives (a list passes any of them that are on); groups narrow each other. The
// error kinds narrow "error" further, so they're a group of their own.
export const FILTER_GROUPS: ListFilter[][] = [
    ['error', 'unread', 'empty'],
    ERRORS.map((e) => `error-${e}` as const),
    SOURCES,
    ['chat', 'owner-added'],
    ['not-joined'],
    ['banned'],
    ['no-rate']
];
const ALL_FILTERS = new Set(FILTER_GROUPS.flat());

export const isErrorKind = (f: ListFilter) => f.startsWith('error-');

export const passes = (l: ModeratedList, f: ListFilter) => PASSES[f](l);

export function filterLists(
    lists: readonly ModeratedList[],
    filters: ReadonlySet<ListFilter>
): ModeratedList[] {
    const groups = FILTER_GROUPS.map((g) =>
        g.filter((f) => filters.has(f))
    ).filter((g) => g.length > 0);
    return lists.filter((l) =>
        groups.every((g) => g.some((f) => passes(l, f)))
    );
}

// "Error" off takes its kinds with it: they'd narrow a list nobody sees chips for.
export function toggleFilter(
    filters: ReadonlySet<ListFilter>,
    f: ListFilter
): Set<ListFilter> {
    const next = new Set(filters);
    if (next.delete(f)) {
        if (f === 'error')
            for (const k of next) if (isErrorKind(k)) next.delete(k);
    } else next.add(f);
    return next;
}

export type ListSort = 'oldest' | 'newest' | 'stale' | 'largest' | 'seller';
export const LIST_SORTS: ListSort[] = [
    'oldest',
    'newest',
    'stale',
    'largest',
    'seller'
];

// Stable sorts over the server's order (oldest added first), which 'oldest' keeps. 'stale': never read first, then
// the longest since its last good read.
const COMPARE: Record<
    ListSort,
    ((a: ModeratedList, b: ModeratedList) => number) | null
> = {
    oldest: null,
    newest: (a, b) => b.createdAt - a.createdAt,
    stale: (a, b) => (a.fetchedAt ?? -Infinity) - (b.fetchedAt ?? -Infinity),
    largest: (a, b) => b.cardCount - a.cardCount,
    seller: (a, b) =>
        (a.owner.username ?? a.owner.displayName).localeCompare(
            b.owner.username ?? b.owner.displayName,
            'uk'
        )
};

export function sortLists(
    lists: readonly ModeratedList[],
    sort: ListSort
): ModeratedList[] {
    const compare = COMPARE[sort];
    return compare ? lists.toSorted(compare) : [...lists];
}

// The view in the address (?f=error,moxfield&sort=stale), so a reload or a shared link keeps it. Unknown values are
// dropped; the default sort has no parameter.
export const FILTERS_PARAM = 'f';
export const SORT_PARAM = 'sort';

export function viewFromUrl(search: string): {
    filters: Set<ListFilter>;
    sort: ListSort;
} {
    const params = new URLSearchParams(search);
    const filters = new Set(
        (params.get(FILTERS_PARAM) ?? '')
            .split(',')
            .filter((f): f is ListFilter => ALL_FILTERS.has(f as ListFilter))
    );
    // kinds only count under "error" (toggleFilter)
    if (!filters.has('error'))
        for (const f of filters) if (isErrorKind(f)) filters.delete(f);
    const sort = params.get(SORT_PARAM) as ListSort;
    return { filters, sort: LIST_SORTS.includes(sort) ? sort : 'oldest' };
}

// The parameters' values for `filters` and `sort`: null for none, in the groups' order whatever order they were
// picked in.
export function viewParams(
    filters: ReadonlySet<ListFilter>,
    sort: ListSort
): Record<typeof FILTERS_PARAM | typeof SORT_PARAM, string | null> {
    const picked = FILTER_GROUPS.flat().filter((f) => filters.has(f));
    return {
        [FILTERS_PARAM]: picked.length ? picked.join(',') : null,
        [SORT_PARAM]: sort === 'oldest' ? null : sort
    };
}
