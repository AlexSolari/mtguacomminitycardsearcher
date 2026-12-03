import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WatchLink, watchUrl } from '@/components/search/watch-link';

// Cards no shop has, gathered into one block at the bottom instead of a section each. Watching them is what's left to
// do, so the block says so, with one button for all of them; each card's bell watches just that one.
export function NotFoundSection({
    entries
}: {
    entries: { id: string; card: string; count: number; typed?: string }[];
}) {
    const one = entries.length === 1 ? entries[0]! : null;
    return (
        <section className='grid gap-3 rounded-xl border border-primary/35 bg-primary/5 px-4 py-3.5 animate-in fade-in duration-500'>
            <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
                {/* wide enough to read as a sentence; on a phone the button goes under it */}
                <div className='min-w-60 flex-1'>
                    <p>
                        {one ? (
                            <b title={typedTitle(one)}>{one.card}</b>
                        ) : (
                            <b>Цих карт</b>
                        )}{' '}
                        <span className='text-muted-foreground'>
                            немає в жодному магазині.
                        </span>
                    </p>
                    <p className='text-xs text-muted-foreground'>
                        Бот напише в Telegram, щойно{' '}
                        {one ? 'вона з’явиться' : 'котрась з’явиться'}.
                    </p>
                </div>
                <Button asChild>
                    <a
                        href={watchUrl(entries.map((e) => e.card))}
                        target='_blank'
                        rel='noopener'
                    >
                        <Bell />
                        {one
                            ? 'Повідомити, коли з’явиться'
                            : 'Стежити за всіма'}
                    </a>
                </Button>
            </div>
            {!one && (
                <ul className='flex flex-wrap gap-2'>
                    {entries.map((e) => (
                        <li
                            key={e.id}
                            title={typedTitle(e)}
                            className='inline-flex items-center gap-2 rounded-full border bg-card/60 py-1 pr-2 pl-3 text-sm'
                        >
                            <span>
                                {e.card}
                                {e.count > 1 && (
                                    <span className='ml-1.5 text-muted-foreground tabular-nums'>
                                        ×{e.count}
                                    </span>
                                )}
                            </span>
                            <WatchLink card={e.card} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

const typedTitle = (e: { typed?: string }) =>
    e.typed ? `Виправлено з «${e.typed}»` : undefined;
