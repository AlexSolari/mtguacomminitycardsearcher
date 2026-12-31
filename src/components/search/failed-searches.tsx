import { AlertTriangle, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { CARDS, plural } from '@/shared/i18n';
import { SHOP_INFO, type ShopId } from '@/shared/shops';
import { cn } from '@/lib/utils';
import type { searchFailures } from '@/lib/results';
import { Button } from '@/components/ui/button';
import { WarningChip } from '@/components/search/stat';

// What a search couldn't check, in the search summary and the order plan: what isn't found there may still be in
// stock. `className` is the frame each gives it. The button searches only these again; without `onRetry` (a search is
// under way) there's none. Nothing when everything was checked.
export function FailedSearches({
    shops,
    reasons,
    onRetry,
    className
}: ReturnType<typeof searchFailures> & {
    onRetry?: () => void;
    className?: string;
}) {
    if (shops.size === 0 && reasons.size === 0) return null;
    return (
        <div
            className={cn(
                'flex flex-wrap items-center justify-between gap-3',
                className
            )}
        >
            <div className='flex min-w-0 flex-col gap-2'>
                <FailedShops shops={shops} />
                <FailedCards reasons={reasons} />
            </div>
            {onRetry && (
                <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={onRetry}
                >
                    <RotateCw className='size-3.5' />
                    Спробувати ще раз
                </Button>
            )}
        </div>
    );
}

// The shops whose search failed, with how many cards each.
function FailedShops({ shops }: { shops: ReadonlyMap<ShopId, number> }) {
    if (shops.size === 0) return null;
    return (
        <Failed label='Пошук не вдався в магазинах:'>
            {[...shops].map(([shop, count]) => (
                <WarningChip key={shop}>
                    {SHOP_INFO[shop].label} · {plural(count, CARDS)}
                </WarningChip>
            ))}
        </Failed>
    );
}

// Cards whose whole search failed (a dropped connection, too many searches), by the reason.
function FailedCards({ reasons }: { reasons: ReadonlyMap<string, number> }) {
    if (reasons.size === 0) return null;
    return (
        <Failed label='Не вдалося виконати пошук:'>
            {[...reasons].map(([reason, count]) => (
                <WarningChip key={reason}>
                    {reason} · {plural(count, CARDS)}
                </WarningChip>
            ))}
        </Failed>
    );
}

function Failed({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className='flex flex-wrap items-center gap-2 text-sm'>
            <AlertTriangle className='size-4 shrink-0 text-destructive' />
            <span className='text-muted-foreground'>{label}</span>
            {children}
        </div>
    );
}
