import { useEffect, useMemo, useState } from 'react';
import { CheckSquare, RefreshCw, Search } from 'lucide-react';
import {
    MAX_SEARCH_RESULTS,
    type ListStatus,
    type ModeratedSeller
} from '@/shared/account';
import {
    ModeratedListItem,
    type Act
} from '@/components/lists/moderated-list-item';
import { SellerItem } from '@/components/lists/seller-item';
import { ApprovedFilters } from '@/components/lists/approved-filters';
import { ModeratedChannels } from '@/components/lists/moderated-channels';
import { ModeratedWatches } from '@/components/watches/moderated-watches';
import { Loading, Notice } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLoader } from '@/hooks/use-loader';
import { LISTS, plural } from '@/shared/i18n';
import { fetchQueue, fetchSellers, refreshLists } from '@/lib/account-api';
import {
    filterLists,
    sortLists,
    toggleFilter,
    viewFromUrl,
    viewParams,
    type ListFilter,
    type ListSort
} from '@/lib/moderation-filters';
import { withParam } from '@/lib/navigation';
import { toggled } from '@/lib/sets';
import { reloadIfSignedOut, SERVER_ERROR } from '@/lib/api-error';

const SEARCH_DELAY_MS = 250;

type Tab = ListStatus | 'channels' | 'sellers' | 'watches';
const TABS: { tab: Tab; label: string }[] = [
    { tab: 'pending', label: 'На перевірці' },
    { tab: 'approved', label: 'Схвалені' },
    { tab: 'rejected', label: 'Відхилені' },
    { tab: 'channels', label: 'Канали' },
    { tab: 'sellers', label: 'Користувачі' },
    { tab: 'watches', label: 'Стеження' }
];

// The tab is kept in the address (/admin?tab=watches), so reloading the page stays on it; the first tab has none
const TAB_PARAM = 'tab';
const tabInUrl = (): Tab => {
    const tab = new URLSearchParams(location.search).get(TAB_PARAM);
    return TABS.find((t) => t.tab === tab)?.tab ?? TABS[0]!.tab;
};
// The tab, and on the approved tab its filters and sort (moderation-filters.ts), are replaced rather than pushed:
// they're filters over one page, so back leaves the page.
function putViewInUrl(
    tab: Tab,
    filters: ReadonlySet<ListFilter>,
    sort: ListSort
) {
    const params = {
        [TAB_PARAM]: tab === TABS[0]!.tab ? null : tab,
        ...viewParams(tab === 'approved' ? filters : new Set(), sort)
    };
    const search = Object.entries(params).reduce(
        (search, [key, value]) => withParam(search, key, value),
        location.search
    );
    history.replaceState(
        history.state,
        '',
        location.pathname + search + location.hash
    );
}
// the filters and sort in the address count only on the approved tab
const viewInUrl = () =>
    tabInUrl() === 'approved'
        ? viewFromUrl(location.search)
        : { filters: new Set<ListFilter>(), sort: 'oldest' as const };

// The tabs of lists; the others (channels, users, watches) load their own
const isListTab = (t: Tab): t is ListStatus =>
    t !== 'channels' && t !== 'sellers' && t !== 'watches';
const SEARCH_PLACEHOLDERS: Partial<Record<Tab, [string, string]>> = {
    sellers: ['Пошук користувача: @username або ім’я', 'Пошук користувачів'],
    watches: ['Пошук: @користувач, ім’я або карта', 'Пошук стежень']
};

// The moderators' page (/admin, see AdminPage): the lists in each state, narrowed by the search (and on the
// approved tab, by filters), the sale channels, the users, and who watches which cards.
export function Moderation() {
    const [tab, setTabState] = useState<Tab>(tabInUrl);
    const [view, setViewState] = useState(viewInUrl);
    const setView = (
        next: Tab,
        filters: ReadonlySet<ListFilter>,
        sort: ListSort
    ) => {
        // leaving the approved tab drops its filters, so coming back shows every list
        const kept =
            next === 'approved'
                ? { filters: new Set(filters), sort }
                : { filters: new Set<ListFilter>(), sort: 'oldest' as const };
        setTabState(next);
        setViewState(kept);
        putViewInUrl(next, kept.filters, kept.sort);
    };
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [reloads, setReloads] = useState(0);
    // approved lists ticked for a refresh
    const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
    const [text, setText] = useState('');
    const [query, setQuery] = useState('');

    const fail = (err: unknown) => {
        if (!reloadIfSignedOut(err)) setError(SERVER_ERROR);
    };

    // no timer when the text already says what's searched (on opening, and after a tab sets both)
    useEffect(() => {
        const next = text.trim();
        if (next === query) return;
        const timer = setTimeout(() => setQuery(next), SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [text]);

    // the sellers' and watches' tabs load their own
    const lists = useLoader(
        isListTab(tab) ? () => fetchQueue(tab, query) : null,
        [tab, query],
        fail,
        reloads
    );
    const shown = useMemo(
        () =>
            lists && tab === 'approved'
                ? sortLists(filterLists(lists, view.filters), view.sort)
                : lists,
        [lists, tab, view]
    );
    // only the ticked lists still shown: a filter hides the others from the refresh too
    const ticked = shown?.filter((l) => selected.has(l.id)) ?? [];
    const allTicked = !!shown?.length && ticked.length === shown.length;
    const filtering = view.filters.size > 0;
    // a new load: an earlier one's error (or a failed action's) no longer applies, nor do the ticks
    useEffect(() => {
        setError(null);
        setSelected(new Set());
    }, [tab, query, reloads]);

    const act: Act = async (action) => {
        setBusy(true);
        setError(null);
        setDone(null);
        try {
            setDone((await action()) ?? null);
            setReloads((n) => n + 1);
        } catch (err) {
            fail(err);
        } finally {
            setBusy(false);
        }
    };

    // the search carries over between the tabs of lists, which it searches alike; the others search for other things
    const showTab = (next: Tab) => {
        setView(next, new Set(), 'oldest');
        if (isListTab(tab) && isListTab(next)) return;
        setText('');
        setQuery('');
    };
    // a seller's lists: a search for their @username, which matches usernames from the start, on the first tab they
    // have lists on; for a chat's poster without one (ADR 0024), their name
    const showListsOf = (seller: ModeratedSeller) => {
        const states: ListStatus[] = ['pending', 'approved', 'rejected'];
        setView(
            states.find((s) => seller.lists[s] > 0) ?? 'pending',
            new Set(),
            'oldest'
        );
        const search =
            seller.username !== null
                ? `@${seller.username}`
                : seller.displayName;
        setText(search);
        setQuery(search);
    };
    const [placeholder, searchLabel] = SEARCH_PLACEHOLDERS[tab] ?? [
        'Пошук: @продавець, ім’я, назва або посилання на список',
        'Пошук списків'
    ];

    return (
        <>
            {tab !== 'channels' && (
                <div className='relative'>
                    <Search className='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground' />
                    <Input
                        type='search'
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        placeholder={placeholder}
                        aria-label={searchLabel}
                        className='h-10 pl-9'
                    />
                </div>
            )}

            {/* filters over one list rather than tabs with panels of their own, so pressed buttons, not a tablist */}
            <div
                role='group'
                aria-label='Що показати'
                className='flex flex-wrap gap-2'
            >
                {TABS.map((t) => (
                    <Button
                        key={t.tab}
                        aria-pressed={tab === t.tab}
                        variant={tab === t.tab ? 'default' : 'outline'}
                        size='sm'
                        onClick={() => showTab(t.tab)}
                    >
                        {t.label}
                    </Button>
                ))}
            </div>

            {error && <Notice tone='error'>{error}</Notice>}
            {done && <Notice tone='ok'>{done}</Notice>}

            {tab === 'channels' ? (
                <ModeratedChannels
                    reloads={reloads}
                    busy={busy}
                    act={act}
                    onError={reloadIfSignedOut}
                />
            ) : tab === 'watches' ? (
                <ModeratedWatches
                    query={query}
                    reloads={reloads}
                    busy={busy}
                    act={act}
                    onError={reloadIfSignedOut}
                />
            ) : tab === 'sellers' ? (
                <Sellers
                    query={query}
                    busy={busy}
                    reloads={reloads}
                    act={act}
                    onShowLists={showListsOf}
                />
            ) : (
                <>
                    {tab === 'approved' && lists && lists.length > 0 && (
                        <>
                            <ApprovedFilters
                                lists={lists}
                                shown={shown?.length ?? 0}
                                filters={view.filters}
                                onToggle={(f) =>
                                    setView(
                                        tab,
                                        toggleFilter(view.filters, f),
                                        view.sort
                                    )
                                }
                                onClear={() =>
                                    setView(tab, new Set(), view.sort)
                                }
                                sort={view.sort}
                                onSort={(sort) =>
                                    setView(tab, view.filters, sort)
                                }
                            />
                            <div className='flex flex-wrap gap-2'>
                                <Button
                                    size='sm'
                                    variant='outline'
                                    disabled={busy || ticked.length === 0}
                                    onClick={() =>
                                        act(() =>
                                            refresh(ticked.map((l) => l.id))
                                        )
                                    }
                                >
                                    <RefreshCw />
                                    Оновити вибрані
                                    {ticked.length > 0 && ` (${ticked.length})`}
                                </Button>
                                <Button
                                    size='sm'
                                    variant='outline'
                                    disabled={!shown?.length}
                                    onClick={() =>
                                        setSelected(
                                            new Set(
                                                allTicked
                                                    ? []
                                                    : shown!.map((l) => l.id)
                                            )
                                        )
                                    }
                                >
                                    <CheckSquare />
                                    {allTicked
                                        ? 'Зняти вибір'
                                        : 'Вибрати всі показані'}
                                </Button>
                                {!query && !filtering && (
                                    <Button
                                        size='sm'
                                        variant='outline'
                                        disabled={busy}
                                        onClick={() =>
                                            act(() => refresh('all'))
                                        }
                                    >
                                        <RefreshCw />
                                        Оновити всі
                                    </Button>
                                )}
                            </div>
                        </>
                    )}

                    {shown === undefined ? (
                        <Loading />
                    ) : shown && shown.length === 0 ? (
                        <p className='text-muted-foreground'>
                            {lists?.length
                                ? 'Жоден список не підходить під фільтри.'
                                : query
                                  ? 'Нічого не знайдено.'
                                  : 'Тут порожньо.'}
                        </p>
                    ) : (
                        shown && (
                            <ul className='grid gap-2'>
                                {shown.map((list) => (
                                    <ModeratedListItem
                                        key={list.id}
                                        list={list}
                                        selected={selected.has(list.id)}
                                        onSelect={() =>
                                            setSelected((s) =>
                                                toggled(s, list.id)
                                            )
                                        }
                                        busy={busy}
                                        act={act}
                                    />
                                ))}
                            </ul>
                        )
                    )}
                </>
            )}
        </>
    );
}

// The "Користувачі" tab: every user, traders and card watchers (or those the search finds), most recently signed
// in first.
function Sellers({
    query,
    busy,
    reloads,
    act,
    onShowLists
}: {
    query: string;
    busy: boolean;
    reloads: number;
    act: Act;
    onShowLists: (seller: ModeratedSeller) => void;
}) {
    const sellers = useLoader(
        () => fetchSellers(query),
        [query],
        reloadIfSignedOut,
        reloads
    );

    if (sellers === undefined) return <Loading />;
    if (sellers === null) return <Notice tone='error'>{SERVER_ERROR}</Notice>;
    if (sellers.length === 0)
        return (
            <p className='text-muted-foreground'>
                {query ? 'Нікого не знайдено.' : 'Користувачів ще немає.'}
            </p>
        );
    return (
        <>
            {sellers.length >= MAX_SEARCH_RESULTS && (
                <p className='text-sm text-muted-foreground'>
                    Показано перших {MAX_SEARCH_RESULTS}: уточніть запит.
                </p>
            )}
            <ul className='grid gap-2'>
                {sellers.map((seller) => (
                    <SellerItem
                        key={seller.id}
                        seller={seller}
                        busy={busy}
                        act={act}
                        onShowLists={() => onShowLists(seller)}
                    />
                ))}
            </ul>
        </>
    );
}

// The lists are read in the background, one every few seconds per source, so the tab shows the new reads only later.
// None queued: the lists asked for aren't approved, or their seller is banned (ListStore.refreshNow).
async function refresh(ids: number[] | 'all') {
    const { refreshed } = await refreshLists(ids);
    return refreshed.length === 0
        ? 'Немає списків, які можна оновити: їх не схвалено або продавця заблоковано.'
        : `Поставлено в чергу на оновлення: ${plural(refreshed.length, LISTS)}. Нові дані з’являться тут за кілька хвилин.`;
}
