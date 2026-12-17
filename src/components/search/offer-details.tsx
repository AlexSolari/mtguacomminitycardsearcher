// An offer's extra line: an auction's countdown and bids, or what a trader's list says of the card.
import { ExternalLink, Hourglass } from 'lucide-react';
import { useNow } from '@/hooks/use-now';
import { formatPrice, formatShortDate, timeLeft } from '@/lib/format';
import { BIDS, plural } from '@/shared/i18n';
import type { AuctionInfo, CardResult } from '@/shared/search-result';

export function AuctionMeta({ auction }: { auction: AuctionInfo }) {
    const now = useNow(30_000); // minute precision is all the countdown shows
    return (
        <div className='flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground'>
            <span className='inline-flex items-center gap-1'>
                <Hourglass className='size-3' />
                {timeLeft(auction.endsAt, now)}
            </span>
            <span>·</span>
            <span>{plural(auction.bids, BIDS)}</span>
            {auction.buyNow !== null && (
                <>
                    <span>·</span>
                    <span>викуп {formatPrice(auction.buyNow)}</span>
                </>
            )}
        </div>
    );
}

// What a trader's list says of the printing, and how fresh the list is: "RVR · retro · оновлено 17 лист."
// A list that names no printing still gets an image, Scryfall's default printing; saying so keeps it from
// passing for the trader's. A list found in a chat post, whose poster hasn't confirmed it by signing in, links that
// post (ADR 0015). The offer itself opens the trader's Telegram: in a tile, whose link is stretched over it,
// the post's link is raised above that.
export function SellerDetails({ link }: { link: CardResult }) {
    const { printing, updatedAt, fromChat, fromChannel } = link.seller!;

    // a sale channel's offer: the post's note, and its date (the offer itself opens the post)
    if (fromChannel)
        return (
            <span className='text-xs text-muted-foreground'>
                {printing && <>{printing} · </>}
                допис {formatShortDate(updatedAt)}
            </span>
        );

    return (
        <span className='text-xs text-muted-foreground'>
            {printing ?? 'друк не вказано'} · оновлено{' '}
            {formatShortDate(updatedAt)}
            {fromChat && (
                <>
                    {' · '}
                    <a
                        href={fromChat.post}
                        target='_blank'
                        rel='noopener noreferrer'
                        onClick={(e) => e.stopPropagation()}
                        title={chatTitle(fromChat.chat)}
                        className='group/post relative z-10 inline-flex items-center gap-0.5 hover:text-primary'
                    >
                        <span className='underline decoration-dotted underline-offset-2 group-hover/post:decoration-solid'>
                            з чату
                        </span>
                        <ExternalLink className='size-3' aria-hidden />
                    </a>
                </>
            )}
        </span>
    );
}

const chatTitle = (chat: string) =>
    `Список із допису в чаті «${chat}». Продавець ще не підтвердив його на сайті.`;
