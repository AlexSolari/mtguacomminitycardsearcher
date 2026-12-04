import { useCallback, useState } from 'react';
import { ClipboardList, LayoutGrid, Rows3 } from 'lucide-react';
import { cn } from '@/lib/utils';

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
const OPTIONS: {
    value: ResultsLayout;
    label: string;
    short?: string;
    icon: typeof LayoutGrid;
}[] = [
    { value: 'grid', label: 'Плитки', icon: LayoutGrid },
    { value: 'table', label: 'Таблиця', icon: Rows3 },
    {
        value: 'plan',
        label: 'Розподіл по магазинах',
        short: 'Розподіл',
        icon: ClipboardList
    }
];

export function ViewToggle({
    view,
    onChange
}: {
    view: ResultsLayout;
    onChange: (v: ResultsLayout) => void;
}) {
    return (
        <div
            role='radiogroup'
            aria-label='Вигляд результатів'
            className='inline-flex rounded-lg border bg-card p-0.5'
        >
            {OPTIONS.map(({ value, label, short, icon: Icon }) => (
                <button
                    key={value}
                    type='button'
                    role='radio'
                    aria-checked={view === value}
                    aria-label={short && label}
                    onClick={() => onChange(value)}
                    className={cn(
                        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition',
                        view === value
                            ? 'bg-primary-fill text-primary-foreground shadow'
                            : 'text-muted-foreground hover:text-foreground'
                    )}
                >
                    <Icon className='size-3.5' />
                    {short ? (
                        <>
                            <span className='sm:hidden'>{short}</span>
                            <span className='hidden sm:inline'>{label}</span>
                        </>
                    ) : (
                        label
                    )}
                </button>
            ))}
        </div>
    );
}
