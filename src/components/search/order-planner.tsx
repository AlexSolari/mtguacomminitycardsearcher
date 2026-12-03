import { useMemo, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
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
import { isComplete } from '@/lib/results';
import { SHOP_IDS, type ShopId } from '@/shared/shops';
import type { SearchEntry } from '@/hooks/use-card-search';
import { PANEL, Stat, WarningChip } from '@/components/search/stat';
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
    onClose
}: {
    entries: SearchEntry[];
    filters: Filters;
    onFiltersChange: (f: Filters) => void;
    onClose: () => void;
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
    const shortCards = new Set(plan.short.map((s) => s.card));
    const searching = entries.some((e) => !isComplete(e));
    const fromPrice = plan.shops.some((s) => s.fromPrice);

    return (
        <div className='flex flex-col gap-4 animate-in fade-in duration-300'>
            <div className='flex flex-wrap items-center gap-3'>
                <button
                    type='button'
                    onClick={onClose}
                    className='inline-flex items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:text-foreground'
                >
                    <ArrowLeft className='size-3.5' />
                    До результатів
                </button>
                <h2 className='font-display text-xl font-semibold tracking-wide'>
                    Розподіл по магазинах
                </h2>
            </div>

            <OfferFilters
                filters={filters}
                onChange={onFiltersChange}
                languages={languageCounts(
                    entries.flatMap((e) => (e.result ? [e.result] : []))
                )}
                shops={SHOP_IDS.map((s) => [s, cardsAt(cards, s)])}
            />

            {searching && (
                <div className='flex items-center gap-2 text-xs text-muted-foreground'>
                    <Loader2 className='size-3.5 animate-spin' />
                    Ще шукаємо: план зміниться, коли відповідять усі магазини.
                </div>
            )}

            <div className={cn(PANEL, 'grid grid-cols-3 gap-4 p-5')}>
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
                <div className='flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-sm'>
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

const cardsAt = (cards: PlanCard[], shop: ShopId) =>
    cards.filter((c) => c.offers.some((o) => o.shop === shop)).length;
