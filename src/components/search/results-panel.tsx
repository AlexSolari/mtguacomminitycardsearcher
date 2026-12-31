import { memo, useEffect, useMemo, useRef } from 'react';
import type { SearchEntry } from '@/hooks/use-card-search';
import { useNbuRate } from '@/hooks/use-nbu-rate';
import { useOfferFilters } from '@/hooks/use-offer-filters';
import { useOfferOrder } from '@/hooks/use-offer-order';
import { usePlanView } from '@/hooks/use-plan-view';
import {
    filterResult,
    isFiltering,
    languageCounts,
    shopCounts
} from '@/lib/filters';
import { isComplete, isNotFound } from '@/lib/results';
import { hasFailed } from '@/lib/retry';
import { CardSection } from '@/components/search/card-section';
import { CardSectionSkeleton } from '@/components/search/card-section-skeleton';
import { NotFoundSection } from '@/components/search/not-found-section';
import { OfferFilters } from '@/components/search/offer-filters';
import { OrderPlanner } from '@/components/search/order-planner';
import { OrderToggle } from '@/components/search/order-toggle';
import { SearchSummary } from '@/components/search/search-summary';
import { ViewToggle, type ResultsView } from '@/components/search/view-toggle';

// what the focus can move to in either view, with a name for screen readers
const RESULTS_GROUP = {
    role: 'group',
    'aria-label': 'Результати пошуку',
    tabIndex: -1
} as const;

// The summary, the filters and one section per searched card (a skeleton until its first shop answers). As soon
// as every shop has answered for a card and none has it, the card moves out of the list into one compact block at
// the bottom. The filters apply to the sections and the summary; "none has it" is judged before them, so a card
// whose offers are all filtered out keeps its section and says so. The order plan replaces all of it while open;
// the view switch opens it, beside tiles and table.
// Memoized: the page re-renders on every keystroke in the card list, which changes none of its props (`entries`
// changes only as a search streams in, and the view's setter is stable).
export const ResultsPanel = memo(function ResultsPanel({
    entries,
    view,
    onViewChange,
    onRetry
}: {
    entries: SearchEntry[];
    view: ResultsView;
    onViewChange: (view: ResultsView) => void;
    onRetry: (entries: SearchEntry[], failed: number[]) => void;
}) {
    const [filters, setFilters] = useOfferFilters();
    const [order, setOrder] = useOfferOrder();
    const nbu = useNbuRate(order === 'mixed');
    const [planOpen, showPlan, hidePlan] = usePlanView();

    const { filtered, languages, shops } = useMemo(() => {
        const results = entries.flatMap((e) => (e.result ? [e.result] : []));
        const filtered = entries.map((e) => {
            const result = e.result && filterResult(e.result, filters);
            return {
                ...e,
                result,
                notFound: !!e.result && isNotFound(e.result),
                hidden:
                    (e.result?.links.length ?? 0) - (result?.links.length ?? 0)
            };
        });
        return {
            filtered,
            languages: languageCounts(results),
            shops: shopCounts(results)
        };
    }, [entries, filters]);

    // switching between the results and the plan starts the new one at its top, if that's scrolled away
    const top = useRef<HTMLDivElement>(null);
    const mounted = useRef(false);
    // the view switch is another one there, so the focus goes with the choice, or the arrow keys would stop working
    const toggle = useRef<HTMLDivElement>(null);
    const refocus = useRef(false);
    useEffect(() => {
        if (!mounted.current) {
            mounted.current = true;
            return;
        }
        if (top.current && top.current.getBoundingClientRect().top < 0)
            top.current.scrollIntoView({ block: 'start' });
        if (refocus.current)
            toggle.current
                ?.querySelector<HTMLInputElement>('input:checked')
                ?.focus({ preventScroll: true });
        refocus.current = false;
    }, [planOpen]);

    // Once everything has answered, what failed can be searched again, but not for a shop the user hid. The button goes
    // away with the failures, so the focus moves to the results it's in.
    const failed = entries.every(isComplete)
        ? filtered.flatMap((e, i) => (hasFailed(e.result) ? [i] : []))
        : [];
    const retry =
        failed.length > 0
            ? () => {
                  onRetry(entries, failed);
                  top.current?.focus({ preventScroll: true });
              }
            : undefined;

    // tiles, table and the plan are one switch; picking tiles or table from the plan also closes it
    const viewToggle = (
        <ViewToggle
            ref={toggle}
            view={planOpen ? 'plan' : view}
            onChange={(next) => {
                refocus.current = planOpen !== (next === 'plan');
                if (next === 'plan') return showPlan();
                onViewChange(next);
                if (planOpen) hidePlan();
            }}
        />
    );

    if (planOpen)
        return (
            <div
                ref={top}
                {...RESULTS_GROUP}
                className='scroll-mt-4 outline-none'
            >
                <OrderPlanner
                    entries={entries}
                    filters={filters}
                    onFiltersChange={setFilters}
                    onRetry={retry}
                    viewToggle={viewToggle}
                />
            </div>
        );

    const notFound = filtered.filter((e) => e.notFound);
    const shown = filtered.filter((e) => !e.notFound);
    // the order is a choice only once there are players' or channels' offers to place
    const hasSellers = shops.some(([shop, n]) => shop === 'traders' && n > 0);

    return (
        <>
            <div
                ref={top}
                {...RESULTS_GROUP}
                className='flex scroll-mt-4 flex-col gap-3 outline-none'
            >
                <SearchSummary
                    entries={filtered}
                    filtered={isFiltering(filters)}
                    onRetry={retry}
                />
                <div className='flex flex-wrap items-start justify-between gap-2'>
                    <div className='flex flex-wrap items-center gap-2'>
                        <OfferFilters
                            filters={filters}
                            onChange={setFilters}
                            languages={languages}
                            shops={shops}
                        />
                        {hasSellers && (
                            <OrderToggle order={order} onChange={setOrder} />
                        )}
                    </div>
                    {viewToggle}
                </div>
            </div>
            {/* each section renders both views; this hides the one not chosen (`contents`: no box of its own, so
                the sections stay items of the page's column) */}
            <div data-view={view} className='group/results contents'>
                {shown.map((entry) =>
                    entry.result ? (
                        <CardSection
                            key={entry.card}
                            result={entry.result}
                            count={entry.count}
                            hidden={entry.hidden}
                            order={hasSellers ? order : 'shops'}
                            nbu={nbu}
                        />
                    ) : (
                        <CardSectionSkeleton
                            key={entry.card}
                            name={entry.card}
                            count={entry.count}
                        />
                    )
                )}
                {notFound.length > 0 && (
                    <NotFoundSection
                        entries={notFound.map((e) => ({
                            id: e.card,
                            card: e.result?.card ?? e.card,
                            count: e.count,
                            typed: e.result?.typed
                        }))}
                    />
                )}
            </div>
        </>
    );
});
