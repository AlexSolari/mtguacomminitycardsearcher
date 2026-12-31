import { useId, useState } from 'react';
import { Check, Undo2 } from 'lucide-react';
import {
    MAX_CHANNEL_PRICE,
    MAX_CHANNEL_QUANTITY,
    type PickedCard,
    type UnclearPost
} from '@/shared/account';
import type { Act } from '@/components/lists/moderated-list-item';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCardSuggestions } from '@/hooks/use-card-suggestions';
import { pickCard, unpickCard } from '@/lib/account-api';
import { errorText, reloadIfSignedOut } from '@/lib/api-error';
import { formatPrice } from '@/lib/format';

const MESSAGES = {
    'unknown-card': 'Scryfall не знає такої карти: оберіть назву з підказок.',
    unavailable: 'Scryfall зараз не відповідає. Спробуйте за хвилину.',
    invalid: 'Перевірте кількість і ціну.',
    'no-post': 'Цей допис уже не потребує вибору: оновіть сторінку.'
};

// What a picked card is offered at: "2 × 150 ₴, фойла"
export const describePick = (p: Omit<PickedCard, 'card'>) =>
    `${p.quantity} × ${formatPrice(p.priceUah)}${p.foil ? ', фойла' : ''}`;

// The card of an unclear post, chosen by a moderator: its name (with Scryfall's suggestions), how many and at what
// price, which the post may already say (`suggestion`). Saved picks stay through the feed's reloads, as long as the
// post is unclear (ADR 0020); a picked post shows its card and a way to take it back.
export function ChannelPick({
    post,
    busy,
    act
}: {
    post: UnclearPost;
    busy: boolean;
    act: Act;
}) {
    const [open, setOpen] = useState(false);
    if (post.pick)
        return (
            <div className='flex flex-wrap items-center gap-2 text-sm'>
                <span className='text-emerald-700 dark:text-emerald-400'>
                    Вибрано: {post.pick.card} · {describePick(post.pick)}
                </span>
                <Button
                    size='sm'
                    variant='outline'
                    disabled={busy}
                    onClick={() => {
                        setOpen(false);
                        act(() => unpickCard(post.post, post.caption));
                    }}
                >
                    <Undo2 />
                    Скасувати вибір
                </Button>
            </div>
        );
    if (!open)
        return (
            <div>
                <Button
                    size='sm'
                    variant='outline'
                    disabled={busy}
                    onClick={() => setOpen(true)}
                >
                    Вибрати карту
                </Button>
            </div>
        );
    return <PickForm post={post} busy={busy} act={act} />;
}

function PickForm({
    post,
    busy,
    act
}: {
    post: UnclearPost;
    busy: boolean;
    act: Act;
}) {
    const [card, setCard] = useState('');
    const [quantity, setQuantity] = useState(
        String(post.suggestion?.quantity ?? 1)
    );
    const [price, setPrice] = useState(
        post.suggestion ? String(post.suggestion.priceUah) : ''
    );
    const [foil, setFoil] = useState(post.suggestion?.foil ?? false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const suggestions = useCardSuggestions(card);
    const listId = useId();

    const count = Number(quantity);
    const priceUah = Number(price);
    const valid =
        card.trim() !== '' &&
        Number.isInteger(count) &&
        count >= 1 &&
        count <= MAX_CHANNEL_QUANTITY &&
        Number.isInteger(priceUah) &&
        priceUah >= 1 &&
        priceUah <= MAX_CHANNEL_PRICE;

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            await pickCard({
                post: post.post,
                caption: post.caption,
                card: card.trim(),
                quantity: count,
                priceUah,
                foil
            });
            act(async () => 'Карту вибрано.');
        } catch (err) {
            if (!reloadIfSignedOut(err)) setError(errorText(err, MESSAGES));
            setSaving(false);
        }
    };

    return (
        <form
            className='grid gap-2'
            onSubmit={(e) => {
                e.preventDefault();
                if (valid && !saving) void save();
            }}
        >
            <div className='flex flex-wrap items-end gap-2'>
                <label className='grid min-w-48 flex-1 gap-1 text-xs text-muted-foreground'>
                    Карта
                    <Input
                        value={card}
                        onChange={(e) => setCard(e.target.value)}
                        list={listId}
                        autoComplete='off'
                        placeholder='Назва карти англійською'
                        maxLength={128}
                    />
                    <datalist id={listId}>
                        {suggestions.map((name) => (
                            <option key={name} value={name} />
                        ))}
                    </datalist>
                </label>
                <label className='grid w-24 gap-1 text-xs text-muted-foreground'>
                    Кількість
                    <Input
                        type='number'
                        inputMode='numeric'
                        min={1}
                        max={MAX_CHANNEL_QUANTITY}
                        value={quantity}
                        onChange={(e) => setQuantity(e.target.value)}
                    />
                </label>
                <label className='grid w-28 gap-1 text-xs text-muted-foreground'>
                    Ціна за шт., ₴
                    <Input
                        type='number'
                        inputMode='numeric'
                        min={1}
                        max={MAX_CHANNEL_PRICE}
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                    />
                </label>
                <label className='flex items-center gap-1.5 pb-2 text-sm'>
                    <input
                        type='checkbox'
                        checked={foil}
                        onChange={(e) => setFoil(e.target.checked)}
                        className='size-4 accent-primary'
                    />
                    Фойла
                </label>
                <Button
                    type='submit'
                    size='sm'
                    disabled={busy || saving || !valid}
                >
                    <Check />
                    Зберегти
                </Button>
            </div>
            {error && (
                <p role='alert' className='text-sm text-destructive'>
                    {error}
                </p>
            )}
        </form>
    );
}
