import { cn } from '@/lib/utils';
import { telegramHandle } from '@/shared/account';
import { clickReporters } from '@/lib/report-click';
import { CARDS, plural } from '@/shared/i18n';
import type { TraderMatch } from '@/lib/order-plan';
import { offerGroup, offerKey } from '@/lib/results';
import type { CardResult } from '@/shared/search-result';
import { PANEL } from '@/components/search/stat';
import { TelegramIcon } from '@/components/icons';
import { Badge, OfferBadges } from '@/components/search/offer-badges';
import { PriceBlock } from '@/components/search/offer-price';
import { SellerDetails } from '@/components/search/offer-details';
import { GroupDivider } from '@/components/search/section-parts';

// Traders who have cards of the list, the most cards first: a lead to message, not part of the plan.
export function PlanTraders({
    traders,
    shortCards
}: {
    traders: TraderMatch[];
    shortCards: Set<string>;
}) {
    return (
        <section className='flex flex-col gap-3'>
            <GroupDivider label='Гравці та канали' count={traders.length} />
            <p className='text-xs text-muted-foreground'>
                Карти зі списків гравців і з публічних Telegram-каналів, що є у
                вашому списку. Ціни TCGplayer для орієнтиру, а ціну в каналі
                вказує автор допису; вони не входять у суму: про ціну й угоду
                домовляйтеся з продавцем у Telegram.
            </p>
            {traders.map((t) => (
                <section
                    key={t.username ?? t.url}
                    className={cn(PANEL, 'flex flex-col')}
                >
                    <header className='flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3'>
                        <a
                            href={t.url}
                            target='_blank'
                            rel='noopener noreferrer'
                            className='inline-flex items-center gap-1.5 text-sm font-medium hover:text-primary hover:underline'
                        >
                            <TelegramIcon className='size-4 text-sky-600 dark:text-sky-400' />
                            {telegramHandle({
                                username: t.username,
                                displayName: t.name
                            })}
                        </a>
                        {t.username !== null && (
                            <span className='text-xs text-muted-foreground'>
                                {t.name}
                            </span>
                        )}
                        <span className='ml-auto text-xs text-muted-foreground'>
                            {t.fromChannel ? 'канал · ' : ''}
                            {plural(t.cards.length, CARDS)} зі списку
                        </span>
                    </header>
                    <div className='overflow-x-auto'>
                        <table className='w-full min-w-120 text-sm'>
                            <tbody>
                                {t.cards.flatMap(({ card, offers }) =>
                                    offers.map((offer) => (
                                        <TraderRow
                                            key={offerKey(offer)}
                                            card={card}
                                            offer={offer}
                                            missing={shortCards.has(card)}
                                        />
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>
            ))}
        </section>
    );
}

function TraderRow({
    card,
    offer,
    missing
}: {
    card: string;
    offer: CardResult;
    missing: boolean; // the shops in the plan lack it
}) {
    const report = clickReporters({
        shop: 'traders',
        card,
        group: offerGroup(offer, 'traders'),
        view: 'plan',
        best: false,
        price: null
    });
    return (
        <tr className='border-b last:border-0'>
            <td className='px-4 py-2'>
                <a
                    href={offer.url}
                    target='_blank'
                    rel='noopener noreferrer'
                    onClick={report.onClick}
                    onAuxClick={report.onAuxClick}
                    className='font-medium hover:text-primary hover:underline'
                >
                    {offer.name}
                </a>
                <div>
                    <SellerDetails link={offer} />
                </div>
            </td>
            <td className='px-3 py-2'>
                <span className='inline-flex flex-wrap items-center gap-1'>
                    <OfferBadges offer={offer} />
                    {missing && (
                        <Badge className='bg-emerald-600 text-white shadow-none'>
                            бракує в магазинах
                        </Badge>
                    )}
                </span>
            </td>
            <td className='py-2 pl-3 pr-4 text-right'>
                <PriceBlock link={offer} best={false} />
            </td>
        </tr>
    );
}
