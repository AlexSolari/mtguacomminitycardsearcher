import type { ModeratedList } from '@/shared/account';
import { SOURCE_LABELS } from '@/components/list-source';
import { Button } from '@/components/ui/button';
import {
    FILTER_GROUPS,
    isErrorKind,
    LIST_SORTS,
    passes,
    type ListFilter,
    type ListSort
} from '@/lib/moderation-filters';

const FILTER_LABELS: Record<ListFilter, string> = {
    error: 'Помилка оновлення',
    'error-not-found': 'Немає за посиланням',
    'error-unreadable': 'Не читається',
    'error-too-large': 'Завеликий',
    'error-unavailable': 'Джерело не відповіло',
    unread: 'Ще не завантажено',
    empty: 'Порожні',
    ...SOURCE_LABELS,
    chat: 'З чату',
    'owner-added': 'Додані продавцем',
    'not-joined': 'Без входу на сайт',
    banned: 'Заблоковані',
    'no-rate': 'Без курсу'
};

const SORT_LABELS: Record<ListSort, string> = {
    oldest: 'Спершу давні',
    newest: 'Спершу нові',
    stale: 'Давно не оновлені',
    largest: 'Найбільші',
    seller: 'За продавцем'
};

// The approved tab's filters, each with how many of the loaded lists it fits, and its sort. A filter that fits
// none is left out unless it's on; the error kinds show only under "Помилка оновлення".
export function ApprovedFilters({
    lists,
    shown,
    filters,
    onToggle,
    onClear,
    sort,
    onSort
}: {
    lists: readonly ModeratedList[];
    shown: number;
    filters: ReadonlySet<ListFilter>;
    onToggle: (f: ListFilter) => void;
    onClear: () => void;
    sort: ListSort;
    onSort: (sort: ListSort) => void;
}) {
    const chips = FILTER_GROUPS.flat()
        .filter((f) => !isErrorKind(f) || filters.has('error'))
        .map((f) => ({ f, count: lists.filter((l) => passes(l, f)).length }))
        .filter(({ f, count }) => count > 0 || filters.has(f));

    return (
        <div className='grid gap-2'>
            <div
                role='group'
                aria-label='Фільтри списків'
                className='flex flex-wrap gap-1.5'
            >
                {chips.map(({ f, count }) => (
                    <Button
                        key={f}
                        size='sm'
                        aria-pressed={filters.has(f)}
                        variant={filters.has(f) ? 'secondary' : 'ghost'}
                        onClick={() => onToggle(f)}
                    >
                        {FILTER_LABELS[f]}
                        <span className='text-muted-foreground tabular-nums'>
                            {count}
                        </span>
                    </Button>
                ))}
            </div>
            <div className='flex flex-wrap items-center gap-x-3 gap-y-2 text-sm'>
                <label className='flex items-center gap-2'>
                    <span className='text-muted-foreground'>Сортувати:</span>
                    <select
                        value={sort}
                        onChange={(e) => onSort(e.target.value as ListSort)}
                        className='h-8 rounded-md border bg-background px-2 text-foreground'
                    >
                        {LIST_SORTS.map((s) => (
                            <option key={s} value={s}>
                                {SORT_LABELS[s]}
                            </option>
                        ))}
                    </select>
                </label>
                {filters.size > 0 && (
                    <>
                        <span className='text-muted-foreground tabular-nums'>
                            Показано {shown} з {lists.length}
                        </span>
                        <Button size='sm' variant='ghost' onClick={onClear}>
                            Скинути фільтри
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}
