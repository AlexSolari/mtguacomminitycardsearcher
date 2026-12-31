import { useCallback, useState, type Ref } from 'react';
import {
    ClipboardList,
    LayoutGrid,
    Rows3,
    type LucideIcon
} from 'lucide-react';
import { Segments, type Segment } from '@/components/segments';

// How offers are laid out (tiles / table), remembered per browser.
export type ResultsView = 'grid' | 'table';
const VIEW_KEY = 'searcher:view';

function loadView(): ResultsView {
    try {
        return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'grid';
    } catch {
        return 'grid';
    }
}

// The setter is the same function every render, so ResultsPanel (memoized) doesn't re-render while the list is typed.
export function useResultsView() {
    const [view, setView] = useState<ResultsView>(loadView);
    const changeView = useCallback((next: ResultsView) => {
        setView(next);
        try {
            localStorage.setItem(VIEW_KEY, next);
        } catch {} // private mode / blocked storage — the choice just won't persist
    }, []);
    return [view, changeView] as const;
}

// What the results show: the offers as tiles or a table, or the order plan (`#plan`, see usePlanView), which
// isn't remembered: it's a view of one search.
export type ResultsLayout = ResultsView | 'plan';

// `short`: the label on a phone, where the full one would wrap the switch onto two lines
const option = (
    value: ResultsLayout,
    label: string,
    Icon: LucideIcon,
    short?: string
): Segment<ResultsLayout> => ({
    value,
    label,
    content: (
        <>
            <Icon className='size-3.5' />
            {short ? (
                <>
                    <span className='sm:hidden'>{short}</span>
                    <span className='hidden sm:inline'>{label}</span>
                </>
            ) : (
                label
            )}
        </>
    )
});
const OPTIONS = [
    option('grid', 'Плитки', LayoutGrid),
    option('table', 'Таблиця', Rows3),
    option('plan', 'Розподіл по магазинах', ClipboardList, 'Розподіл')
];

export function ViewToggle({
    view,
    onChange,
    ref
}: {
    view: ResultsLayout;
    onChange: (v: ResultsLayout) => void;
    ref?: Ref<HTMLDivElement>;
}) {
    return (
        <Segments
            ref={ref}
            label='Вигляд результатів'
            value={view}
            options={OPTIONS}
            onChange={onChange}
        />
    );
}
