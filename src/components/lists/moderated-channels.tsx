import { Check, ExternalLink, X } from 'lucide-react';
import type { ChannelCard, ModeratedChannel } from '@/shared/account';
import { OFFERS, POSTS, plural } from '@/shared/i18n';
import { ChannelPick, describePick } from '@/components/lists/channel-pick';
import type { Act } from '@/components/lists/moderated-list-item';
import { Loading, Notice } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { SERVER_ERROR } from '@/lib/api-error';
import { useLoader } from '@/hooks/use-loader';
import { fetchChannels, reviewChannel } from '@/lib/account-api';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

// How the bot says why it couldn't split a post (and ours: name-not-found)
const REASONS: Record<string, string> = {
    'mixed-lot': 'лот із різних карт, ціна одна',
    'no-name-line': 'не знайдено рядка з назвою',
    'several-prices': 'кілька цін в одному рядку',
    'name-not-found': 'назву не вдалося розпізнати як карту'
};

// The moderators' "Канали" tab (/admin): the public Telegram channels whose posts offer single cards (ADR 0020).
// A channel is approved or removed as a whole, not offer by offer. Under each, the cards it offers now, and the posts
// the bot couldn't split into offers, for a moderator to pick the card of (ChannelPick). `onError` gets a failed load (a 401 reloads the page).
export function ModeratedChannels({
    reloads,
    busy,
    act,
    onError
}: {
    reloads: number;
    busy: boolean;
    act: Act;
    onError: (err: unknown) => boolean;
}) {
    const channels = useLoader(() => fetchChannels(), [], onError, reloads);

    if (channels === undefined) return <Loading />;
    if (channels === null) return <Notice tone='error'>{SERVER_ERROR}</Notice>;
    if (channels.length === 0)
        return (
            <p className='text-muted-foreground'>
                Каналів із пропозиціями ще немає.
            </p>
        );
    return (
        <ul className='grid gap-2'>
            {channels.map((channel) => (
                <ChannelItem
                    key={channel.username}
                    channel={channel}
                    busy={busy}
                    act={act}
                />
            ))}
        </ul>
    );
}

function ChannelItem({
    channel,
    busy,
    act
}: {
    channel: ModeratedChannel;
    busy: boolean;
    act: Act;
}) {
    return (
        <li className='grid gap-3 rounded-lg border bg-card px-4 py-3'>
            <div className='grid min-w-0 gap-0.5'>
                <p className='font-medium'>
                    {channel.title}{' '}
                    <a
                        href={`https://t.me/${channel.username}`}
                        target='_blank'
                        rel='noopener noreferrer'
                        className='text-sm font-normal text-primary hover:underline'
                    >
                        @{channel.username}
                    </a>
                </p>
                <p className='text-sm text-muted-foreground'>
                    <Status status={channel.status} />
                    {' · '}
                    {plural(channel.offers, OFFERS)}
                    {' · не розібрано: '}
                    {plural(channel.unclearCount, POSTS)}
                    {' · з’явився '}
                    {formatDate(channel.firstSeenAt)}
                </p>
            </div>
            <div className='flex flex-wrap gap-2'>
                {channel.status !== 'approved' && (
                    <Button
                        size='sm'
                        disabled={busy}
                        onClick={() =>
                            act(() =>
                                reviewChannel(channel.username, 'approved')
                            )
                        }
                    >
                        <Check />
                        Схвалити
                    </Button>
                )}
                {channel.status !== 'rejected' && (
                    <Button
                        size='sm'
                        variant='outline'
                        disabled={busy}
                        onClick={() =>
                            act(() =>
                                reviewChannel(channel.username, 'rejected')
                            )
                        }
                    >
                        <X />
                        Відхилити
                    </Button>
                )}
            </div>
            {channel.cards.length > 0 && (
                <details className='text-sm'>
                    <summary className='cursor-pointer text-muted-foreground'>
                        Завантажені карти
                    </summary>
                    <ul className='mt-2 grid gap-1'>
                        {channel.cards.map((card) => (
                            <LoadedCard
                                key={`${card.post}|${card.card}`}
                                card={card}
                            />
                        ))}
                    </ul>
                    {channel.offers > channel.cards.length && (
                        <p className='mt-2 text-xs text-muted-foreground'>
                            Показано найновіші {channel.cards.length} з{' '}
                            {channel.offers}.
                        </p>
                    )}
                </details>
            )}
            {channel.unclear.length > 0 && (
                <details className='text-sm'>
                    <summary className='cursor-pointer text-muted-foreground'>
                        Дописи, які не вдалося розібрати
                    </summary>
                    <ul className='mt-2 grid gap-2'>
                        {channel.unclear.map((post) => (
                            <li
                                key={`${post.post}|${post.caption}`}
                                className='grid gap-1.5 rounded-md bg-muted/50 px-3 py-2'
                            >
                                <p className='text-xs text-muted-foreground'>
                                    {REASONS[post.reason] ?? post.reason}
                                    {' · '}
                                    {formatDate(post.postedAt)}
                                    {' · '}
                                    <a
                                        href={post.post}
                                        target='_blank'
                                        rel='noopener noreferrer'
                                        className='inline-flex items-center gap-0.5 text-primary hover:underline'
                                    >
                                        допис
                                        <ExternalLink
                                            className='size-3'
                                            aria-hidden
                                        />
                                    </a>
                                </p>
                                {/* the caption is the channel's text: shown as text, line breaks kept */}
                                <p className='whitespace-pre-wrap break-words'>
                                    {post.caption}
                                </p>
                                <ChannelPick
                                    post={post}
                                    busy={busy}
                                    act={act}
                                />
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </li>
    );
}

const STATUS_LABELS = {
    pending: 'на перевірці',
    approved: 'схвалено',
    rejected: 'відхилено'
} as const;

function Status({ status }: { status: ModeratedChannel['status'] }) {
    return (
        <span
            className={cn(
                status === 'pending' && 'text-amber-700 dark:text-amber-400',
                status === 'approved' &&
                    'text-emerald-700 dark:text-emerald-400',
                status === 'rejected' && 'text-destructive'
            )}
        >
            {STATUS_LABELS[status]}
        </span>
    );
}

// A card the channel offers now: what the bot read from a post, or a moderator's pick from an unclear one.
function LoadedCard({ card }: { card: ChannelCard }) {
    return (
        <li className='flex flex-wrap items-baseline gap-x-2 rounded-md bg-muted/50 px-3 py-1.5'>
            <span className='font-medium'>{card.card}</span>
            <span className='text-muted-foreground'>{describePick(card)}</span>
            {card.manual && (
                <span className='text-xs text-emerald-700 dark:text-emerald-400'>
                    вибрано вручну
                </span>
            )}
            <a
                href={card.post}
                target='_blank'
                rel='noopener noreferrer'
                className='inline-flex items-center gap-0.5 text-xs text-primary hover:underline'
            >
                допис
                <ExternalLink className='size-3' aria-hidden />
            </a>
            <span className='text-xs text-muted-foreground'>
                {formatDate(card.postedAt)}
            </span>
        </li>
    );
}
