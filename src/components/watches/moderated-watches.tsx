import { Trash2 } from 'lucide-react';
import { MAX_SEARCH_RESULTS } from '@/shared/account';
import type { ModeratedWatcher, Watch } from '@/shared/watches';
import { CARDS, CARDS_ACCUSATIVE, HOURS, USERS, plural } from '@/shared/i18n';
import { CHECK_EVERY_HOURS } from '@/shared/watches';
import { Thumbnail, WatchStatus } from '@/components/watches/watch-item';
import { BanButton, type Act } from '@/components/lists/moderated-list-item';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/layout/page-layout';
import { SERVER_ERROR } from '@/lib/api-error';
import { useLoader } from '@/hooks/use-loader';
import { useNow } from '@/hooks/use-now';
import { fetchWatchers, removeAnyWatch, setBanned } from '@/lib/account-api';
import { formatDate, formatPrice } from '@/lib/format';
import { searchQuery } from '@/lib/search-url';
import { cn } from '@/lib/utils';

// The moderators' "Стеження" tab (/admin): who watches which cards, and how many distinct cards the checker searches
// against how many it can. A moderator removes a watch or bans its owner (not another moderator) through `act`, which
// reloads the tab. `onError` gets a failed load (a 401 reloads the page).
export function ModeratedWatches({
    query,
    reloads,
    busy,
    act,
    onError
}: {
    query: string;
    reloads: number;
    busy: boolean;
    act: Act;
    onError: (err: unknown) => boolean;
}) {
    const data = useLoader(
        () => fetchWatchers(query),
        [query],
        onError,
        reloads
    );
    const now = useNow(60_000);

    if (data === undefined) return <Loading />;
    if (data === null) return <Notice tone='error'>{SERVER_ERROR}</Notice>;
    return (
        <>
            <p className='text-sm text-muted-foreground'>
                Стежить {plural(data.users, USERS)}. Перевіряємо{' '}
                {plural(data.cards, CARDS_ACCUSATIVE)} з {data.capacity}, які
                встигаємо кожні {plural(CHECK_EVERY_HOURS, HOURS)}
                {data.cards > data.capacity &&
                    ': більше, тож перевірки йдуть рідше'}
                .
            </p>
            {data.watchers.length >= MAX_SEARCH_RESULTS && (
                <p className='text-sm text-muted-foreground'>
                    Показано перших {MAX_SEARCH_RESULTS}: уточніть запит.
                </p>
            )}
            {data.watchers.length === 0 ? (
                <p className='text-muted-foreground'>
                    {query ? 'Нічого не знайдено.' : 'Ще ніхто не стежить.'}
                </p>
            ) : (
                <ul className='grid gap-3'>
                    {data.watchers.map((watcher) => (
                        <WatcherItem
                            key={watcher.id}
                            watcher={watcher}
                            now={now}
                            busy={busy}
                            act={act}
                        />
                    ))}
                </ul>
            )}
        </>
    );
}

function WatcherItem({
    watcher,
    now,
    busy,
    act
}: {
    watcher: ModeratedWatcher;
    now: number;
    busy: boolean;
    act: Act;
}) {
    const remove = (watch: Watch) => {
        if (
            !confirm(
                `Прибрати «${watch.card}» зі стеження @${watcher.username}?`
            )
        )
            return;
        act(async () => {
            await removeAnyWatch(watch.id);
            return `Прибрали «${watch.card}» зі стеження @${watcher.username}.`;
        });
    };
    return (
        <li className='rounded-lg border bg-card'>
            <div className='flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2'>
                <b>{watcher.displayName}</b>
                <a
                    href={`https://t.me/${watcher.username}`}
                    target='_blank'
                    rel='noreferrer'
                    className='text-sm text-muted-foreground hover:text-primary'
                >
                    @{watcher.username}
                </a>
                {watcher.admin && (
                    <span className='text-xs text-muted-foreground'>
                        модератор
                    </span>
                )}
                {watcher.banned && (
                    <span className='text-xs font-medium text-destructive'>
                        заблоковано: не перевіряємо
                    </span>
                )}
                <span className='ml-auto text-xs text-muted-foreground'>
                    {plural(watcher.watches.length, CARDS)}
                </span>
                {!watcher.admin && (
                    <BanButton
                        banned={watcher.banned}
                        who={`@${watcher.username}`}
                        disabled={busy}
                        onToggle={(banned) =>
                            act(() => setBanned(watcher.id, banned))
                        }
                    />
                )}
            </div>
            <ul className='grid grid-cols-1 divide-y'>
                {watcher.watches.map((watch) => (
                    <WatchRow
                        key={watch.id}
                        watch={watch}
                        now={now}
                        busy={busy}
                        onRemove={() => remove(watch)}
                    />
                ))}
            </ul>
        </li>
    );
}

function WatchRow({
    watch,
    now,
    busy,
    onRemove
}: {
    watch: Watch;
    now: number;
    busy: boolean;
    onRemove: () => void;
}) {
    const expired = watch.expiresAt <= now;
    const search = `/${searchQuery([{ name: watch.card, count: 1 }])}`;
    return (
        <li className='flex items-center gap-3 px-3 py-2'>
            <div className={cn(expired && 'opacity-50')}>
                <Thumbnail card={watch.card} />
            </div>
            <div className='grid min-w-0 flex-1 gap-1'>
                <a
                    href={search}
                    className={cn(
                        'font-medium break-words hover:text-primary',
                        expired && 'text-muted-foreground'
                    )}
                >
                    {watch.card}
                </a>
                <div className='flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground'>
                    <WatchStatus
                        watch={watch}
                        expired={expired}
                        search={search}
                    />
                    <span>
                        {watch.maxPrice === null
                            ? 'будь-яка ціна'
                            : `до ${formatPrice(watch.maxPrice)}`}
                    </span>
                    <span>додано {formatDate(watch.createdAt)}</span>
                    {!expired && (
                        <span>діє до {formatDate(watch.expiresAt)}</span>
                    )}
                </div>
            </div>
            <Button
                variant='ghost'
                size='icon-sm'
                onClick={onRemove}
                disabled={busy}
                title='Прибрати зі стеження'
                aria-label={`Прибрати «${watch.card}» зі стеження`}
            >
                <Trash2 />
            </Button>
        </li>
    );
}
