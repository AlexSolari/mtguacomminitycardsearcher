import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

// The card the search summary and the order plan's blocks sit on.
export const PANEL = 'rounded-2xl border bg-card';

// The padding and gaps of a panel of Stats, tighter on phones.
export const STATS_PANEL = 'gap-3 p-4 sm:gap-4 sm:p-5';

// A figure under a small label, as in the search summary and the order plan. `accent`: the one that matters most
// (the total). Smaller on phones, where three of them sit above the first result.
export function Stat({
    label,
    accent,
    children
}: {
    label: string;
    accent?: boolean;
    children: ReactNode;
}) {
    return (
        <div className='flex flex-col gap-0.5'>
            <span className='text-xs text-muted-foreground sm:text-sm'>
                {label}
            </span>
            <span
                className={cn(
                    'text-lg font-semibold tabular-nums sm:text-2xl',
                    accent && 'text-primary'
                )}
            >
                {children}
            </span>
        </div>
    );
}

// Something the list is missing: a card short or not found, a shop whose search failed.
export function WarningChip({ children }: { children: ReactNode }) {
    return (
        <span className='rounded-full border border-destructive/30 bg-destructive/10 px-2.5 py-0.5 text-xs text-destructive'>
            {children}
        </span>
    );
}
