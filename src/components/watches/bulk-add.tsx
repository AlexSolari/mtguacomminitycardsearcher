import { useState, type ReactNode } from 'react';
import { BellPlus, Loader2 } from 'lucide-react';
import type { Watch } from '@/shared/watches';
import { normalize } from '@/shared/matching';
import { Notice } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const SHOWN = 40;
// a filter helps past this many
const FILTER_FROM = 20;

type Outcome = { added: Watch[]; failed: { card: string; reason: string }[] };

// Several cards to watch in one go, at any price: a search's "Стежити за всіма", or a list's cards (ImportList).
// All are ticked when there's room for them all (`room`); otherwise none, for the user to pick up to `room`, with a
// filter and the first SHOWN until they ask for all (a deck has a hundred cards, mostly not the ones wanted). Cards
// already watched are left out, so their price limits stay; the names are as the search or list spells them, so this
// is a guess, and one it misses is only renewed.
export function BulkAdd({
    intro,
    cards,
    watched,
    room,
    onAdd,
    onDone
}: {
    intro: ReactNode;
    cards: string[];
    watched: Watch[];
    room: number;
    onAdd: (cards: string[]) => Promise<Outcome>;
    onDone?: () => void;
}) {
    // as the panel opened: what it adds isn't "already watched"
    const [known] = useState(
        () => new Set(watched.map((w) => normalize(w.card)))
    );
    const fresh = cards.filter((c) => !known.has(normalize(c)));
    const already = cards.filter((c) => known.has(normalize(c)));
    const [picked, setPicked] = useState<ReadonlySet<string>>(
        () => new Set(fresh.length <= room ? fresh : [])
    );
    const [filter, setFilter] = useState('');
    const [all, setAll] = useState(false);
    const [saving, setSaving] = useState(false);
    const [outcome, setOutcome] = useState<Outcome | null>(null);

    if (outcome)
        return (
            <>
                {outcome.added.length > 0 && (
                    <Notice tone='ok'>
                        Додано до стеження:{' '}
                        {outcome.added.map((w) => w.card).join(', ')}.
                    </Notice>
                )}
                {outcome.failed.length > 0 && (
                    <Notice tone='error'>
                        <ul className='grid gap-1'>
                            {outcome.failed.map((f) => (
                                <li key={f.card}>
                                    <b>{f.card}</b>: {f.reason}
                                </li>
                            ))}
                        </ul>
                    </Notice>
                )}
            </>
        );
    if (fresh.length === 0)
        return <Notice>Ви вже стежите за всіма цими картами.</Notice>;

    const chosen = fresh.filter((c) => picked.has(c));
    const needle = normalize(filter.trim());
    const matching = needle
        ? fresh.filter((c) => normalize(c).includes(needle))
        : fresh;
    // ticked cards stay in view, whatever the filter and the cut
    const shown = all || needle ? matching : matching.slice(0, SHOWN);
    const visible = [...shown, ...chosen.filter((c) => !shown.includes(c))];
    const toggle = (card: string) =>
        setPicked((p) => {
            const next = new Set(p);
            if (!next.delete(card)) next.add(card);
            return next;
        });

    async function add() {
        setSaving(true);
        setOutcome(await onAdd(chosen));
        setSaving(false);
    }

    return (
        <section className='grid gap-3 rounded-lg border border-primary/35 bg-primary/5 px-4 py-3'>
            <p className='text-sm'>{intro}</p>
            {fresh.length > room && (
                <p className='text-xs text-muted-foreground'>
                    {room > 0
                        ? `Виберіть до ${room}: стільки ще можна додати.`
                        : 'Місця більше немає: видаліть кілька карт зі стеження, щоб додати ці.'}
                </p>
            )}
            {fresh.length > FILTER_FROM && (
                <Input
                    type='search'
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder='Знайти карту в списку'
                    aria-label='Знайти карту в списку'
                    className='h-9 bg-card'
                />
            )}
            <ul className='flex flex-wrap gap-2'>
                {visible.map((card) => {
                    const on = picked.has(card);
                    // with no room left, only ticked cards can change
                    const locked = !on && chosen.length >= room;
                    return (
                        <li key={card}>
                            <label
                                className={cn(
                                    'inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm',
                                    on
                                        ? 'border-primary/50 bg-card'
                                        : 'bg-card/40 text-muted-foreground',
                                    locked && 'cursor-not-allowed opacity-60'
                                )}
                            >
                                <input
                                    type='checkbox'
                                    checked={on}
                                    disabled={locked || saving}
                                    onChange={() => toggle(card)}
                                    className='accent-primary'
                                />
                                {card}
                            </label>
                        </li>
                    );
                })}
            </ul>
            {needle && matching.length === 0 && (
                <p className='text-xs text-muted-foreground'>
                    У списку такої карти немає.
                </p>
            )}
            {!all && !needle && matching.length > SHOWN && (
                <Button
                    variant='link'
                    size='sm'
                    className='justify-self-start px-0'
                    onClick={() => setAll(true)}
                >
                    Показати всі ({fresh.length})
                </Button>
            )}
            {already.length > 0 && (
                <p className='text-xs text-muted-foreground'>
                    Уже стежите: {already.join(', ')}.
                </p>
            )}
            <div className='flex flex-wrap gap-2'>
                <Button onClick={add} disabled={saving || chosen.length === 0}>
                    {saving ? (
                        <Loader2 className='animate-spin' />
                    ) : (
                        <BellPlus />
                    )}
                    {chosen.length === fresh.length
                        ? 'Стежити за всіма'
                        : 'Стежити за вибраними'}{' '}
                    ({chosen.length})
                </Button>
                {onDone && (
                    <Button variant='ghost' onClick={onDone} disabled={saving}>
                        Не треба
                    </Button>
                )}
            </div>
        </section>
    );
}
