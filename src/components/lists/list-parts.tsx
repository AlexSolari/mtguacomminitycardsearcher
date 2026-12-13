import { Fragment } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ListRefreshError, ListSource, MyList } from '@/shared/account';
import { CARDS, plural } from '@/shared/i18n';
import { formatDate } from '@/lib/format';

export const SOURCE_LABELS: Record<ListSource, string> = {
    mtggoldfish: 'MTGGoldfish',
    manabox: 'ManaBox',
    moxfield: 'Moxfield'
};

// The sources' icons, loaded from their sites like the shops' (SHOP_INFO). MTGGoldfish's /favicon.ico is empty
// (it's behind Cloudflare), so it's the icon its pages link to.
const SOURCE_ICONS: Record<ListSource, string> = {
    mtggoldfish:
        'https://assets1.mtggoldfish.com/assets/goldfish-32-921a4c78.png',
    manabox: 'https://manabox.app/favicon.ico',
    moxfield: 'https://moxfield.com/favicon.ico'
};

// A source's name with its icon, in running text: the icon is the text's size and sits on its baseline
// (-0.125em centres a 1em square on lowercase letters), the name keeps the text's style.
export function SourceName({ source }: { source: ListSource }) {
    return (
        <span className='whitespace-nowrap'>
            <img
                src={SOURCE_ICONS[source]}
                alt=''
                className='mr-1 inline-block size-[1em] rounded-sm align-[-0.125em]'
                loading='lazy'
            />
            {SOURCE_LABELS[source]}
        </span>
    );
}

// Why the last refresh failed; the cards from the refresh before stay in search meanwhile.
const REFRESH_ERRORS: Record<ListRefreshError, string> = {
    'not-found':
        'оновлення не вдалося: списку немає за посиланням (його видалили або закрили)',
    unreadable: 'оновлення не вдалося: не вийшло прочитати список',
    'too-large':
        'оновлення не вдалося: список завеликий, розділіть його на кілька',
    unavailable: 'оновлення не вдалося, спробуємо ще раз пізніше'
};

// The list's own name once it's been read, else its link; either opens the list.
export function ListName({ list }: { list: MyList }) {
    return (
        <a
            href={list.url}
            target='_blank'
            rel='noopener noreferrer'
            className='inline-flex min-w-0 items-center gap-1.5 font-medium hover:text-primary'
        >
            <span className='truncate'>
                {list.title ?? list.url.replace(/^https:\/\/(www\.)?/, '')}
            </span>
            <ExternalLink className='size-3.5 shrink-0 text-muted-foreground' />
        </a>
    );
}

// The chat post a list was imported from (ADR 0015): "з допису в чаті «Торговий майданчик MTG»".
export function ListPost({ list }: { list: MyList }) {
    if (!list.post) return null;
    return (
        <p className='text-sm text-muted-foreground'>
            з{' '}
            <a
                href={list.post.url}
                target='_blank'
                rel='noopener noreferrer'
                className='text-primary hover:underline'
            >
                допису в чаті «{list.post.chat}»
            </a>
        </p>
    );
}

// Where the list stands: waiting for review, rejected, or approved and (once read) how many cards it has.
export function ListStatusLine({ list }: { list: MyList }) {
    const parts: { text: string; className?: string }[] = [
        { text: SOURCE_LABELS[list.source] },
        list.status === 'pending'
            ? {
                  text: 'чекає на перевірку',
                  className: 'text-amber-700 dark:text-amber-400'
              }
            : list.status === 'rejected'
              ? { text: 'відхилено', className: 'text-destructive' }
              : {
                    text: 'схвалено',
                    className: 'text-emerald-700 dark:text-emerald-400'
                }
    ];
    if (list.status === 'approved')
        parts.push(
            list.fetchedAt === null
                ? { text: 'карти ще завантажуються' }
                : {
                      text: `${plural(list.cardCount, CARDS)}, оновлено ${formatDate(list.fetchedAt)}`
                  }
        );
    if (list.lastError)
        parts.push({
            text: REFRESH_ERRORS[list.lastError],
            className: 'text-destructive'
        });
    return (
        <p className='text-sm text-muted-foreground'>
            {parts.map((p, i) => (
                <Fragment key={i}>
                    {i > 0 && ' · '}
                    <span className={p.className}>{p.text}</span>
                </Fragment>
            ))}
        </p>
    );
}
