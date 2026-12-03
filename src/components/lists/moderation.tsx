import { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { MAX_SEARCH_RESULTS, type ListStatus } from '@/shared/account';
import {
    ModeratedListItem,
    type Act
} from '@/components/lists/moderated-list-item';
import { SellerItem } from '@/components/lists/seller-item';
import { ModeratedWatches } from '@/components/watches/moderated-watches';
import { Loading, Notice, SERVER_ERROR } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLoader } from '@/hooks/use-loader';
import { LISTS, plural } from '@/shared/i18n';
import {
    ApiError,
    fetchQueue,
    fetchSellers,
    refreshLists,
    searchLists
} from '@/lib/account-api';

const SEARCH_DELAY_MS = 250;

// An expired session (401) reloads the page to sign in again; anything else is for the caller to show. Only a 401:
// a 403 would reload in a loop (ADR 0012).
function reloadIfSignedOut(err: unknown): boolean {
    if (!(err instanceof ApiError && err.status === 401)) return false;
    location.reload();
    return true;
}

type Tab = ListStatus | 'sellers' | 'watches';
const TABS: { tab: Tab; label: string }[] = [
    { tab: 'pending', label: 'На перевірці' },
    { tab: 'approved', label: 'Схвалені' },
    { tab: 'rejected', label: 'Відхилені' },
    { tab: 'sellers', label: 'Користувачі' },
    { tab: 'watches', label: 'Стеження' }
];

// The tabs of lists; the others (users, watches) load and search their own
const isListTab = (t: Tab): t is ListStatus =>
    t !== 'sellers' && t !== 'watches';
const SEARCH_PLACEHOLDERS: Partial<Record<Tab, [string, string]>> = {
    sellers: ['Пошук користувача: @username або ім’я', 'Пошук користувачів'],
    watches: ['Пошук: @користувач, ім’я або карта', 'Пошук стежень']
};

// The moderators' page (/admin, see AdminPage): the lists by state or found by the search, the users, and who
// watches which cards.
export function Moderation() {
    const [tab, setTab] = useState<Tab>('pending');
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

    useEffect(() => {
        const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [text]);

    // the sellers' and watches' tabs load their own
    const lists = useLoader(
        isListTab(tab)
            ? () => (query ? searchLists(query) : fetchQueue(tab))
            : null,
        [tab, query, reloads],
        fail
    );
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

    const showTab = (next: Tab) => {
        setTab(next);
        setText('');
        setQuery('');
    };
    // a seller's lists: a search for their @username, which matches usernames from the start
    const showListsOf = (username: string) => {
        setTab('pending');
        setText(`@${username}`);
        setQuery(`@${username}`);
    };
    // the list tabs aren't highlighted while the search shows lists from all of them
    const current = (t: Tab) => tab === t && (!isListTab(t) || !query);
    const [placeholder, searchLabel] = SEARCH_PLACEHOLDERS[tab] ?? [
        'Пошук: @продавець, ім’я, назва або посилання на список',
        'Пошук списків'
    ];
    const approved = lists?.some((l) => l.status === 'approved') ?? false;

    return (
        <>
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

            {/* filters over one list rather than tabs with panels of their own, so pressed buttons, not a tablist */}
            <div
                role='group'
                aria-label='Що показати'
                className='flex flex-wrap gap-2'
            >
                {TABS.map((t) => (
                    <Button
                        key={t.tab}
                        aria-pressed={current(t.tab)}
                        variant={current(t.tab) ? 'default' : 'outline'}
                        size='sm'
                        onClick={() => showTab(t.tab)}
                    >
                        {t.label}
                    </Button>
                ))}
            </div>

            {error && <Notice tone='error'>{error}</Notice>}
            {done && <Notice tone='ok'>{done}</Notice>}

            {tab === 'watches' ? (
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
                    {approved && (query || tab === 'approved') && (
                        <div className='flex flex-wrap gap-2'>
                            <Button
                                size='sm'
                                variant='outline'
                                disabled={busy || selected.size === 0}
                                onClick={() =>
                                    act(() => refresh([...selected]))
                                }
                            >
                                <RefreshCw />
                                Оновити вибрані
                                {selected.size > 0 && ` (${selected.size})`}
                            </Button>
                            {!query && (
                                <Button
                                    size='sm'
                                    variant='outline'
                                    disabled={busy}
                                    onClick={() => act(() => refresh('all'))}
                                >
                                    <RefreshCw />
                                    Оновити всі
                                </Button>
                            )}
                        </div>
                    )}

                    {query && lists && lists.length >= MAX_SEARCH_RESULTS && (
                        <p className='text-sm text-muted-foreground'>
                            Показано перші {MAX_SEARCH_RESULTS}: уточніть запит.
                        </p>
                    )}

                    {lists === undefined ? (
                        <Loading />
                    ) : lists && lists.length === 0 ? (
                        <p className='text-muted-foreground'>
                            {query ? 'Нічого не знайдено.' : 'Тут порожньо.'}
                        </p>
                    ) : (
                        lists && (
                            <ul className='grid gap-2'>
                                {lists.map((list) => (
                                    <ModeratedListItem
                                        key={list.id}
                                        list={list}
                                        selected={selected.has(list.id)}
                                        onSelect={() =>
                                            setSelected((s) =>
                                                toggle(s, list.id)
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
    onShowLists: (username: string) => void;
}) {
    const sellers = useLoader(
        () => fetchSellers(query),
        [query, reloads],
        reloadIfSignedOut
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
                        onShowLists={() => onShowLists(seller.username)}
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

const toggle = (set: ReadonlySet<number>, id: number) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
};
