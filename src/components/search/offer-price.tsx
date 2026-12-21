import { cn } from '@/lib/utils';
import { formatPrice, formatUsd } from '@/lib/format';
import { sellerUah } from '@/lib/results';
import type { CardResult } from '@/shared/search-result';

// Price with its qualifier ("від" / "ставка" / "старт") and, for discounts, the struck-through old price.
// `nbuRate`: the NBU's dollar rate in the mixed order, for players without a rate of their own (ADR 0023)
export function PriceBlock({
    link,
    best,
    nbuRate
}: {
    link: CardResult;
    best: boolean;
    nbuRate?: number;
}) {
    if (link.seller?.fromChannel) return <ChannelPrice link={link} />;
    if (link.seller) return <TraderPrice link={link} nbuRate={nbuRate} />;
    return (
        <span className='flex flex-col items-end leading-tight'>
            {link.oldPrice !== undefined && (
                <span className='text-xs text-muted-foreground line-through tabular-nums'>
                    {formatPrice(link.oldPrice)}
                </span>
            )}
            <span
                className={cn(
                    'whitespace-nowrap text-sm font-semibold tabular-nums',
                    best ? 'text-primary' : 'text-foreground'
                )}
            >
                {(link.auction || link.fromPrice) && (
                    <span className='mr-1 text-xs font-normal text-muted-foreground'>
                        {link.auction
                            ? link.auction.currentBid !== null
                                ? 'ставка'
                                : 'старт'
                            : 'від'}
                    </span>
                )}
                {link.price === null ? '—' : formatPrice(link.price)}
            </span>
        </span>
    );
}

// A trader's offer: TCGplayer's price for the card (from Scryfall, or the list's own), as a guide; the trader
// names their own price. In UAH at the trader's rate when they set one, with the dollar price it came from
// underneath; otherwise in USD, with its source underneath. "≈" when it's for the card or its set rather than this
// exact printing. In the mixed order, a trader without a rate is shown at the NBU's, which the list's note names.
function TraderPrice({
    link,
    nbuRate
}: {
    link: CardResult;
    nbuRate?: number;
}) {
    const uah = sellerUah(link, nbuRate);
    const approx = link.approxPrice && (
        <span className='mr-0.5 font-normal text-muted-foreground'>≈</span>
    );
    if (link.usdPrice === undefined)
        return <span className='text-sm font-semibold text-foreground'>—</span>;
    if (uah === null)
        return (
            <span
                className='flex flex-col items-end leading-tight'
                title='Ціна TCGplayer у доларах, для орієнтиру. Свою ціну назве продавець.'
            >
                <span className='whitespace-nowrap text-sm font-semibold tabular-nums text-foreground'>
                    {approx}
                    {formatUsd(link.usdPrice)}
                </span>
                <span className='text-xs text-muted-foreground'>TCGplayer</span>
            </span>
        );
    if (link.usdRate === undefined)
        return (
            <span
                className='flex flex-col items-end leading-tight'
                title='Ціна TCGplayer у доларах за курсом НБУ, для орієнтиру. Свою ціну назве продавець.'
            >
                <span className='whitespace-nowrap text-sm font-semibold tabular-nums text-foreground'>
                    {approx}
                    {formatPrice(uah)}
                </span>
                <span className='whitespace-nowrap text-xs tabular-nums text-muted-foreground'>
                    TCGplayer {formatUsd(link.usdPrice)}
                </span>
            </span>
        );
    return (
        <span
            className='flex flex-col items-end leading-tight'
            title='Ціна TCGplayer у доларах за курсом продавця, для орієнтиру. Остаточну ціну назве продавець.'
        >
            <span className='whitespace-nowrap text-sm font-semibold tabular-nums text-foreground'>
                {approx}
                {formatPrice(uah)}
            </span>
            <span className='whitespace-nowrap text-xs tabular-nums text-muted-foreground'>
                TCGplayer {formatUsd(link.usdPrice)} ×{' '}
                {link.usdRate!.toLocaleString('uk-UA')}
            </span>
        </span>
    );
}

// A sale channel's offer: the price its post asks. The post's author's word, not checked and perhaps out of date, so
// it says so on hover and isn't marked best.
function ChannelPrice({ link }: { link: CardResult }) {
    return (
        <span
            className='flex flex-col items-end leading-tight'
            title='Ціна з допису в каналі: її вказав автор, сайт її не перевіряє. Допис може бути застарілим.'
        >
            <span className='whitespace-nowrap text-sm font-semibold tabular-nums text-foreground'>
                {formatPrice(link.askingUah!)}
            </span>
            <span className='text-xs text-muted-foreground'>з допису</span>
        </span>
    );
}
