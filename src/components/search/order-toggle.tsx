import { ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { OfferOrder } from '@/lib/offer-order';
import { SelectMenu } from '@/components/search/select-menu';

const OPTIONS: { value: OfferOrder; label: string }[] = [
    { value: 'shops', label: 'Магазини першими' },
    { value: 'players', label: 'Гравці першими' },
    { value: 'mixed', label: 'Разом' }
];

// Shops' offers first, players' and channels' first, or all of them by price (ADR 0023). A menu on phones, where
// the segments don't fit beside the filters.
export function OrderToggle({
    order,
    onChange
}: {
    order: OfferOrder;
    onChange: (order: OfferOrder) => void;
}) {
    return (
        <>
            <SelectMenu
                label='Порядок'
                icon={ArrowUpDown}
                value={order}
                defaultValue='shops'
                options={OPTIONS}
                onChange={onChange}
                className='sm:hidden'
            />
            <div
                role='radiogroup'
                aria-label='Порядок'
                className='inline-flex items-center rounded-lg border bg-card p-0.5 max-sm:hidden'
            >
                {OPTIONS.map(({ value, label }) => (
                    <button
                        key={value}
                        type='button'
                        role='radio'
                        aria-checked={order === value}
                        onClick={() => onChange(value)}
                        className={cn(
                            'inline-flex items-center whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition',
                            order === value
                                ? 'bg-primary-fill text-primary-foreground shadow'
                                : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        {label}
                    </button>
                ))}
            </div>
        </>
    );
}
