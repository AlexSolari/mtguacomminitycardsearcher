import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { clickReporters } from '@/lib/report-click';
import type { PlanLine, ShopOrder } from '@/lib/order-plan';
import { offerKey } from '@/lib/results';
import { formatPrice } from '@/lib/format';
import { PANEL } from '@/components/search/stat';
import { OfferBadges } from '@/components/search/offer-badges';
import { PriceBlock } from '@/components/search/offer-price';
import { ShopBadge } from '@/components/shop-badge';

// One shop's part of the plan: what to buy there and its subtotal. `without`: what leaving the shop out would
// change (copies the other shops lack, or the extra cost of buying them elsewhere).
export function PlanShopOrder({
    order,
    without
}: {
    order: ShopOrder;
    without?: { copies: number; total: number };
}) {
    return (
        <section className={cn(PANEL, 'flex flex-col')}>
            <header className='flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3'>
                <ShopBadge
                    shop={order.shop}
                    link
                    className='text-sm font-medium text-foreground'
                />
                <span className='text-xs text-muted-foreground tabular-nums'>
                    {order.copies} шт.
                </span>
                {without && (
                    <span className='text-xs text-muted-foreground'>
                        {without.copies > 0
                            ? `без нього бракуватиме ${without.copies} шт.`
                            : `без нього +${formatPrice(without.total)}`}
                    </span>
                )}
                <span className='ml-auto text-lg font-semibold tabular-nums'>
                    {order.fromPrice && (
                        <span className='mr-1 text-xs font-normal text-muted-foreground'>
                            від
                        </span>
                    )}
                    {formatPrice(order.subtotal)}
                </span>
            </header>
            <div className='overflow-x-auto'>
                <table className='w-full min-w-120 text-sm'>
                    <tbody>
                        {order.lines.map((line) => (
                            <PlanRow key={offerKey(line.offer)} line={line} />
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

function PlanRow({ line }: { line: PlanLine }) {
    const { card, offer, qty } = line;
    const report = clickReporters({
        shop: offer.shop,
        card,
        group: 'exact',
        view: 'plan',
        best: false,
        price: offer.price
    });
    return (
        <tr className='border-b last:border-0'>
            <td className='w-12 py-2 pl-4 font-semibold tabular-nums text-muted-foreground'>
                {qty}×
            </td>
            <td className='px-3 py-2'>
                <a
                    href={offer.url}
                    target='_blank'
                    rel='noopener noreferrer'
                    onClick={report.onClick}
                    onAuxClick={report.onAuxClick}
                    className='group inline-flex items-center gap-1.5 font-medium hover:text-primary hover:underline'
                >
                    {card}
                    <ExternalLink className='size-3 opacity-50 group-hover:opacity-100' />
                </a>
                {offer.name !== card && (
                    <div className='text-xs text-muted-foreground'>
                        {offer.name}
                    </div>
                )}
            </td>
            <td className='px-3 py-2'>
                <OfferBadges offer={offer} />
            </td>
            <td className='px-3 py-2 text-right'>
                <PriceBlock link={offer} best={false} />
            </td>
            <td className='w-28 py-2 pl-3 pr-4 text-right font-semibold tabular-nums'>
                {qty > 1 && formatPrice(qty * offer.price!)}
            </td>
        </tr>
    );
}
