import { Loader2 } from 'lucide-react';
import { CARDS_ACCUSATIVE, plural } from '@/shared/i18n';
import { summarize } from '@/lib/results';
import type { SearchEntry } from '@/hooks/use-card-search';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FailedSearches } from '@/components/search/failed-searches';
import {
    PANEL,
    Stat,
    STATS_PANEL,
    WarningChip
} from '@/components/search/stat';

// Live totals over the cards searched so far (see summarize in results.ts). `entries` are already filtered, so
// every figure is for the offers shown.
export function SearchSummary({
    entries,
    filtered,
    onRetry
}: {
    entries: SearchEntry[];
    filtered?: boolean;
    onRetry?: () => void; // searches what failed again
}) {
    const { cards, finished, found, offers, total, missing, short, failures } =
        summarize(entries);
    const remaining = cards - finished;
    const unchecked = failures.shops.size + failures.reasons.size > 0;

    return (
        <div
            className={cn(
                PANEL,
                STATS_PANEL,
                'flex flex-col animate-in fade-in duration-500'
            )}
        >
            {/* Read out by screen readers, which don't see sections fill in: once when a search starts and once
                when it ends, not on every shop's answer. Always rendered: a live region must exist before it changes.
                No card noun: "із 3 карт" needs the genitive, which plural() doesn't give. */}
            <p role='status' className='sr-only'>
                {remaining > 0
                    ? 'Шукаємо в магазинах…'
                    : `Пошук завершено. Знайдено ${found} із ${cards}.${unchecked ? ' Не все вдалося перевірити.' : ''}`}
            </p>
            <div className='grid grid-cols-3 gap-3 sm:gap-4'>
                <Stat label='Знайдено'>
                    {found} / {cards}
                </Stat>
                <Stat label='Пропозиції'>{offers}</Stat>
                <Stat label='Мінімальна сума' accent>
                    {formatPrice(total)}
                </Stat>
            </div>
            {remaining > 0 && (
                <div className='flex flex-col gap-2'>
                    <div className='flex items-center gap-2 text-xs text-muted-foreground'>
                        <Loader2 className='size-3.5 animate-spin' />
                        Шукаємо ще {plural(remaining, CARDS_ACCUSATIVE)}…
                    </div>
                    <div className='h-1 overflow-hidden rounded-full bg-muted'>
                        <div
                            className='h-full rounded-full bg-primary transition-[width] duration-500 ease-out'
                            style={{
                                width: `${(finished / cards) * 100}%`
                            }}
                        />
                    </div>
                </div>
            )}
            <FailedSearches
                {...failures}
                onRetry={onRetry}
                className='border-t pt-4'
            />
            {short.length > 0 && (
                <div className='flex flex-wrap items-center gap-2 border-t pt-4 text-sm'>
                    <span className='text-muted-foreground'>
                        Недостатньо в наявності:
                    </span>
                    {short.map((s) => (
                        <WarningChip key={s.card}>
                            {s.card} · {s.copies} з {s.count}
                        </WarningChip>
                    ))}
                </div>
            )}
            {missing.length > 0 && (
                <div className='flex flex-wrap items-center gap-2 border-t pt-4 text-sm'>
                    <span className='text-muted-foreground'>
                        {filtered
                            ? 'Немає точних збігів з цими фільтрами:'
                            : 'Немає точних збігів:'}
                    </span>
                    {missing.map((card) => (
                        <WarningChip key={card}>{card}</WarningChip>
                    ))}
                </div>
            )}
        </div>
    );
}
