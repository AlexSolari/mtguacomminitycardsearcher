import { useMemo, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
    filterResult,
    languageCounts,
    type OfferFilters as Filters
} from '@/lib/filters';
import {
    planCards,
    planOptions,
    planOrder,
    shopsWithOffers,
    traderMatches,
    withoutShop,
    type PlanCard
} from '@/lib/order-plan';
import { isComplete, searchFailures } from '@/lib/results';
import { SHOP_IDS, type ShopId } from '@/shared/shops';
import type { SearchEntry } from '@/hooks/use-card-search';
import {
    PANEL,
    Stat,
    STATS_PANEL,
    WarningChip
} from '@/components/search/stat';
import { FailedSearches } from '@/components/search/failed-searches';
import { OfferFilters } from '@/components/search/offer-filters';
import { formatPrice } from '@/lib/format';
import { optionKey, PlanOptions } from '@/components/search/plan-options';
import { PlanShopOrder } from '@/components/search/plan-shop-order';
import { PlanTraders } from '@/components/search/plan-traders';

// The order plan: which shop to buy each card from, among the shops ticked in the shop filter, which it shares
// with the results (ticking a shop here ticks it there). The language and foil filters apply too: a plan for
// non-foil EN cards shouldn't buy a Japanese foil. Traders' lists are listed under it, outside the totals.
export function OrderPlanner({
    entries,
    filters,
    onFiltersChange,
    onRetry,
    viewToggle
}: {
    entries: SearchEntry[];
    filters: Filters;
    onFiltersChange: (f: Filters) => void;
    onRetry?: () => void; // searches what failed again
    viewToggle: ReactNode; // the results' view switch, which also leaves the plan
}) {
    // every shop's offers, filtered by finish and language only: the shops are the plan's to choose
    const filtered = useMemo(() => {
        const f = { ...filters, hiddenShops: [] };
        return entries.map((e) => ({
            ...e,
            result: e.result && filterResult(e.result, f)
        }));
    }, [entries, filters]);
    const cards = useMemo(() => planCards(filtered), [filtered]);
    const candidates = useMemo(
        () =>
            shopsWithOffers(
                cards,
                SHOP_IDS.filter((s) => !filters.hiddenShops.includes(s))
            ),
        [cards, filters.hiddenShops]
    );
    const options = useMemo(
        () => planOptions(cards, candidates),
        [cards, candidates]
    );
    // the row picked in the table; by default (or once the shops change and it's gone) the cheapest plan
    const [picked, setPicked] = useState<string | null>(null);
    const chosen =
        options.find((o) => optionKey(o) === picked) ?? options.at(-1);
    const plan = useMemo(
        () => planOrder(cards, new Set(chosen?.shops ?? [])),
        [cards, chosen]
    );
    const traders = useMemo(() => traderMatches(filtered), [filtered]);
    // a shop the user hid isn't the plan's to buy from, so its failure changes nothing
    const failures = useMemo(() => {
        const { shops, reasons } = searchFailures(filtered);
        for (const shop of filters.hiddenShops) shops.delete(shop);
        return { shops, reasons };
    }, [filtered, filters.hiddenShops]);
    const shortCards = new Set(plan.short.map((s) => s.card));
    const searching = entries.some((e) => !isComplete(e));
    const fromPrice = plan.shops.some((s) => s.fromPrice);

    return (
        <div className='flex flex-col gap-4 animate-in fade-in duration-300'>
            {/* the view switch names this view; the heading is for screen readers */}
            <h2 className='sr-only'>Розподіл по магазинах</h2>

            {/* the totals, then the filters and the view switch: the same places as the results' summary and bar,
                so switching views doesn't move the switch */}
            <div className={cn(PANEL, STATS_PANEL, 'grid grid-cols-3')}>
                <Stat label='Сума' accent>
                    {fromPrice && (
                        <span className='mr-1 text-sm font-normal text-muted-foreground'>
                            від
                        </span>
                    )}
                    {formatPrice(plan.total)}
                </Stat>
                <Stat label='Копій'>
                    {plan.copies} / {plan.wanted}
                </Stat>
                <Stat label='Магазинів'>{plan.shops.length}</Stat>
            </div>

            <div className='flex flex-wrap items-start justify-between gap-2'>
                <OfferFilters
                    filters={filters}
                    onChange={onFiltersChange}
                    languages={languageCounts(
                        entries.flatMap((e) => (e.result ? [e.result] : []))
                    )}
                    shops={SHOP_IDS.map((s) => [s, cardsAt(cards, s)])}
                />
                {viewToggle}
            </div>

            {searching && (
                <div className='flex items-center gap-2 text-xs text-muted-foreground'>
                    <Loader2 className='size-3.5 animate-spin' />
                    Ще шукаємо: план зміниться, коли відповідять усі магазини.
                </div>
            )}

            {/* before the plan: a shop that wasn't checked may have what the plan lacks, or have it cheaper */}
            <FailedSearches
                {...failures}
                onRetry={onRetry}
                className={WARNING}
            />

            {options.length > 1 && (
                <PlanOptions
                    options={options}
                    chosen={chosen}
                    wanted={plan.wanted}
                    onPick={(o) => setPicked(optionKey(o))}
                />
            )}

            {plan.shops.map((order) => (
                <PlanShopOrder
                    key={order.shop}
                    order={order}
                    without={
                        plan.shops.length > 1
                            ? withoutShop(cards, chosen!.shops, order.shop)
                            : undefined
                    }
                />
            ))}

            {plan.short.length > 0 && (
                <div
                    className={cn(
                        WARNING,
                        'flex flex-wrap items-center gap-2 text-sm'
                    )}
                >
                    <span className='text-muted-foreground'>
                        {plan.shops.length
                            ? 'Бракує в цих магазинах:'
                            : 'Немає в обраних магазинах:'}
                    </span>
                    {plan.short.map((s) => (
                        <WarningChip key={s.card}>
                            {s.card} · {s.copies} з {s.count}
                        </WarningChip>
                    ))}
                </div>
            )}

            {/* "Гравці" hidden in the results is hidden here too: the plan shares their filters */}
            {traders.length > 0 && !filters.hiddenShops.includes('traders') && (
                <PlanTraders traders={traders} shortCards={shortCards} />
            )}
        </div>
    );
}

// The frame of what the plan lacks: cards short, shops not checked.
const WARNING = 'rounded-xl border border-dashed px-4 py-3';

const cardsAt = (cards: PlanCard[], shop: ShopId) =>
    cards.filter((c) => c.offers.some((o) => o.shop === shop)).length;
