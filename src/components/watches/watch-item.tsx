import { useState, type FormEvent, type ReactNode } from 'react';
import { Check, Pencil, RotateCw, Trash2, X } from 'lucide-react';
import { WATCH_DAYS, type Watch } from '@/shared/watches';
import { DAYS, OFFERS, plural } from '@/shared/i18n';
import { formatDate, formatPrice } from '@/lib/format';
import { searchQuery } from '@/lib/search-url';
import { typedPrice } from '@/lib/watch-price';
import { scryfallImage } from '@/lib/scryfall';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useNearViewport } from '@/hooks/use-near-viewport';

// A watch this close to its end offers renewing, as an expired one does.
const RENEW_BEFORE_MS = 7 * 24 * 60 * 60_000;

// Scryfall's small image of the card (a redirect), loaded once the row is near the viewport; the frame stays empty
// if it fails.
export function Thumbnail({ card }: { card: string }) {
    const [ref, near] = useNearViewport<HTMLDivElement>();
    const [failed, setFailed] = useState(false);
    return (
        <div
            ref={ref}
            className='aspect-488/680 w-10 shrink-0 overflow-hidden rounded-sm bg-muted'
        >
            {near && !failed && (
                <img
                    src={scryfallImage(card, 'small')}
                    alt=''
                    onError={() => setFailed(true)}
                    className='size-full object-cover'
                />
            )}
        </div>
    );
}

const CHIP =
    'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap';

function Chip({
    tone,
    title,
    children
}: {
    tone: 'wait' | 'off';
    title?: string;
    children: ReactNode;
}) {
    return (
        <span
            title={title}
            className={cn(
                CHIP,
                tone === 'wait'
                    ? 'bg-muted text-muted-foreground'
                    : 'border border-dashed text-muted-foreground'
            )}
        >
            {children}
        </span>
    );
}

// Whether the card is in stock, from the last check: what the user came to the page to see.
export function WatchStatus({
    watch,
    expired,
    search
}: {
    watch: Watch;
    expired: boolean;
    search: string;
}) {
    const checked =
        watch.checkedAt === null
            ? undefined
            : `Перевірено ${formatDate(watch.checkedAt)}`;
    if (expired)
        return (
            <Chip tone='off'>Закінчилося {formatDate(watch.expiresAt)}</Chip>
        );
    if (watch.found > 0)
        return (
            <a
                href={search}
                title={checked}
                className={cn(
                    CHIP,
                    'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400'
                )}
            >
                <span className='size-1.5 rounded-full bg-current' />
                Є: {plural(watch.found, OFFERS)}
                {watch.fromPrice !== null &&
                    ` · від ${formatPrice(watch.fromPrice)}`}
            </a>
        );
    if (watch.checkedAt === null)
        return <Chip tone='wait'>Ще не перевіряли</Chip>;
    return (
        <Chip tone='wait' title={checked}>
            <span className='size-1.5 rounded-full bg-current' />
            Немає в наявності
        </Chip>
    );
}

// The price limit, changed in place. Saving it renews the watch, as adding the card again does. The field closes once
// it's saved; if that fails, or the price was changed again meanwhile, it stays open with what was typed.
function PriceLimit({
    maxPrice,
    onSave
}: {
    maxPrice: number | null;
    onSave: (maxPrice: number | null) => Promise<Watch | null>; // null: it failed
}) {
    const [text, setText] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const label =
        maxPrice === null ? 'будь-яка ціна' : `до ${formatPrice(maxPrice)}`;
    if (text === null)
        return (
            <button
                type='button'
                onClick={() =>
                    setText(maxPrice === null ? '' : String(maxPrice))
                }
                title='Змінити найвищу ціну'
                className='group inline-flex items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:text-foreground'
            >
                {label}
                <Pencil className='size-3 opacity-50 group-hover:opacity-100' />
            </button>
        );
    const price = typedPrice(text);
    async function save(e: FormEvent) {
        e.preventDefault();
        if (price === undefined || saving) return;
        setSaving(true);
        const saved = await onSave(price);
        setSaving(false);
        if (saved) setText((now) => (now === text ? null : now));
    }
    return (
        <form onSubmit={save} className='flex items-center gap-1'>
            <Input
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setText(null)}
                inputMode='numeric'
                placeholder='будь-яка'
                aria-label='Найвища ціна, гривень (порожньо — будь-яка)'
                aria-invalid={price === undefined}
                className='h-7 w-24 text-xs'
            />
            <span className='text-xs text-muted-foreground'>₴</span>
            <Button
                type='submit'
                variant='ghost'
                size='icon-sm'
                disabled={price === undefined || saving}
                aria-label='Зберегти ціну'
            >
                <Check />
            </Button>
            <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                onClick={() => setText(null)}
                aria-label='Скасувати'
            >
                <X />
            </Button>
        </form>
    );
}

// One watched card on /watches: its image and name (a link to its search), whether it's in stock, its price limit,
// and the ways to renew (near or past its end) and delete it.
export function WatchItem({
    watch,
    now,
    onSave,
    onRemove
}: {
    watch: Watch;
    now: number;
    onSave: (maxPrice: number | null) => Promise<Watch | null>; // null: it failed
    onRemove: () => void;
}) {
    const expired = watch.expiresAt <= now;
    const ending = !expired && watch.expiresAt - now < RENEW_BEFORE_MS;
    const search = `/${searchQuery([{ name: watch.card, count: 1 }])}`;
    return (
        <li className='flex items-center gap-3 px-3 py-2.5'>
            <a
                href={search}
                tabIndex={-1}
                aria-hidden
                className={cn(expired && 'opacity-50')}
            >
                <Thumbnail card={watch.card} />
            </a>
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
                <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
                    <WatchStatus
                        watch={watch}
                        expired={expired}
                        search={search}
                    />
                    <PriceLimit maxPrice={watch.maxPrice} onSave={onSave} />
                    {ending && (
                        <span className='text-xs text-muted-foreground'>
                            діє до {formatDate(watch.expiresAt)}
                        </span>
                    )}
                </div>
            </div>
            {(expired || ending) && (
                <Button
                    variant='outline'
                    size='sm'
                    onClick={() => onSave(watch.maxPrice)}
                    title={`Стежити ще ${plural(WATCH_DAYS, DAYS)} від сьогодні`}
                >
                    <RotateCw />
                    <span className='max-sm:sr-only'>Поновити</span>
                </Button>
            )}
            <Button
                variant='ghost'
                size='icon-sm'
                onClick={onRemove}
                title='Не стежити'
                aria-label='Не стежити'
            >
                <Trash2 />
            </Button>
        </li>
    );
}
