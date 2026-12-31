import { ArrowUpDown } from 'lucide-react';
import type { OfferOrder } from '@/lib/offer-order';
import { SelectMenu } from '@/components/search/select-menu';
import { Segments } from '@/components/segments';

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
            <Segments
                label='Порядок'
                value={order}
                options={OPTIONS}
                onChange={onChange}
                className='max-sm:hidden'
            />
        </>
    );
}
