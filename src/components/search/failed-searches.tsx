import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { CARDS, plural } from '@/shared/i18n';
import { SHOP_INFO, type ShopId } from '@/shared/shops';
import { cn } from '@/lib/utils';
import { WarningChip } from '@/components/search/stat';

// The shops whose search failed, with how many cards each: what isn't found there may still be in stock. In the
// search summary and the order plan; `className` is the frame each gives it. Nothing when every shop answered.
export function FailedShops({
    shops,
    className
}: {
    shops: ReadonlyMap<ShopId, number>;
    className?: string;
}) {
    if (shops.size === 0) return null;
    return (
        <Failed label='Пошук не вдався в магазинах:' className={className}>
            {[...shops].map(([shop, count]) => (
                <WarningChip key={shop}>
                    {SHOP_INFO[shop].label} · {plural(count, CARDS)}
                </WarningChip>
            ))}
        </Failed>
    );
}

// Cards whose whole search failed (a dropped connection, too many searches), by the reason. For the order plan: in
// the results each card's section says so.
export function FailedCards({
    reasons,
    className
}: {
    reasons: ReadonlyMap<string, number>;
    className?: string;
}) {
    if (reasons.size === 0) return null;
    return (
        <Failed label='Не вдалося виконати пошук:' className={className}>
            {[...reasons].map(([reason, count]) => (
                <WarningChip key={reason}>
                    {reason} · {plural(count, CARDS)}
                </WarningChip>
            ))}
        </Failed>
    );
}

function Failed({
    label,
    className,
    children
}: {
    label: string;
    className?: string;
    children: ReactNode;
}) {
    return (
        <div
            className={cn(
                'flex flex-wrap items-center gap-2 text-sm',
                className
            )}
        >
            <AlertTriangle className='size-4 shrink-0 text-destructive' />
            <span className='text-muted-foreground'>{label}</span>
            {children}
        </div>
    );
}
