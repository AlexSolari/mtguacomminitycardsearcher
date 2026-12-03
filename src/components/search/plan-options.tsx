import { useId } from 'react';
import { cn } from '@/lib/utils';
import { plural, SHOPS } from '@/shared/i18n';
import { SHOP_INFO } from '@/shared/shops';
import type { PlanOption } from '@/lib/order-plan';
import { formatPrice } from '@/lib/format';
import { PANEL } from '@/components/search/stat';
import { ShopBadge } from '@/components/shop-badge';

// Which option a row is, kept across renders: its shops.
export const optionKey = (o: PlanOption) => [...o.shops].sort().join(',');

// The best plan for each number of shops; picking a row shows that plan.
export function PlanOptions({
    options,
    chosen,
    wanted,
    onPick
}: {
    options: PlanOption[];
    chosen: PlanOption | undefined;
    wanted: number;
    onPick: (o: PlanOption) => void;
}) {
    // A plain table, with a real radio button per row: screen readers keep the rows' cells and headers, and the
    // radios bring the keys of a radio group (Tab to the chosen one, arrows to move). A click anywhere on a row picks
    // it too, for the mouse.
    const group = useId();
    return (
        <div className={cn(PANEL, 'overflow-x-auto')}>
            <table className='w-full min-w-120 text-sm'>
                <caption className='px-4 pt-3 text-left text-xs text-muted-foreground'>
                    Найдешевший план для кожної кількості магазинів
                </caption>
                <thead>
                    <tr className='border-b text-left text-sm text-muted-foreground'>
                        <th className='py-2.5 pl-4 font-medium'>
                            <span className='sr-only'>Вибрати</span>
                        </th>
                        <th className='px-3 py-2.5 font-medium'>Магазинів</th>
                        <th className='px-3 py-2.5 font-medium'>Магазини</th>
                        <th className='px-3 py-2.5 text-right font-medium'>
                            Копій
                        </th>
                        <th className='py-2.5 pl-3 pr-4 text-right font-medium'>
                            Сума
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {options.map((o) => {
                        const on = o === chosen;
                        return (
                            <tr
                                key={optionKey(o)}
                                onClick={() => onPick(o)}
                                className={cn(
                                    'cursor-pointer border-b transition-colors last:border-0 hover:bg-primary/5 has-focus-visible:bg-primary/5',
                                    on && 'bg-primary/9'
                                )}
                            >
                                <td className='w-0 py-2 pl-4'>
                                    <input
                                        type='radio'
                                        name={group}
                                        checked={on}
                                        onChange={() => onPick(o)}
                                        aria-label={`${plural(o.shops.length, SHOPS)}: ${o.shops.map((s) => SHOP_INFO[s].label).join(', ')}, ${formatPrice(o.total)}`}
                                        className='size-4 accent-primary'
                                    />
                                </td>
                                <td className='px-3 py-2 font-semibold tabular-nums'>
                                    {o.shops.length}
                                </td>
                                <td className='px-3 py-2'>
                                    <div className='flex flex-wrap gap-x-3 gap-y-1'>
                                        {o.shops.map((s) => (
                                            <ShopBadge key={s} shop={s} />
                                        ))}
                                    </div>
                                </td>
                                <td
                                    className={cn(
                                        'px-3 py-2 text-right tabular-nums',
                                        o.copies < wanted && 'text-destructive'
                                    )}
                                >
                                    {o.copies} / {wanted}
                                </td>
                                <td
                                    className={cn(
                                        'py-2 pl-3 pr-4 text-right font-semibold tabular-nums',
                                        on && 'text-primary'
                                    )}
                                >
                                    {formatPrice(o.total)}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
