import { useState, type FormEvent } from 'react';
import { BellPlus, Loader2 } from 'lucide-react';
import { CARDS, plural } from '@/shared/i18n';
import { WatchItem } from '@/components/watches/watch-item';
import { BulkAdd } from '@/components/watches/bulk-add';
import { ImportList } from '@/components/watches/import-list';
import {
    HowItWorks,
    TelegramPanel
} from '@/components/watches/watches-sidebar';
import { DeleteAccount } from '@/components/account';
import { Loading, Notice } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMyWatches } from '@/hooks/use-my-watches';
import { useNow } from '@/hooks/use-now';
import { typedPrice } from '@/lib/watch-price';
import { cn } from '@/lib/utils';

// Several cards offered at once (BulkAdd), from a search or a list. `key` makes a new offer a new panel.
type Offer = {
    key: number;
    from: 'search' | 'list';
    title: string | null;
    cards: string[];
};

// The signed-in user's watches: adding a card (`initialCards` from a search's link: one fills the form, several are
// offered at once) or a list's cards (ImportList), and the cards they watch, with the bot's setup, how it works and
// deleting the account beside them. The data and the requests are in useMyWatches; this keeps the form.
export function CardWatches({ initialCards }: { initialCards: string[] }) {
    const { data, error, ...watches } = useMyWatches();
    const now = useNow(60_000);
    const [card, setCard] = useState(
        initialCards.length === 1 ? initialCards[0]! : ''
    );
    const [price, setPrice] = useState('');
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState<{
        card: string;
        renewed: boolean;
    } | null>(null);
    const [offer, setOffer] = useState<Offer | null>(
        initialCards.length > 1
            ? { key: 0, from: 'search', title: null, cards: initialCards }
            : null
    );

    const maxPrice = typedPrice(price);
    const full = data ? data.watches.length >= data.max : false;
    // the bot has written to them about a card, so it can
    const reached = !!data?.watches.some((w) => w.notifiedAt !== null);

    async function add(e: FormEvent) {
        e.preventDefault();
        if (!data || !card.trim() || maxPrice === undefined || saving) return;
        setSaving(true);
        setSaved(null);
        const known = new Set(data.watches.map((w) => w.id));
        const watch = await watches.save(card.trim(), maxPrice);
        if (watch) {
            setCard('');
            setPrice('');
            setSaved({ card: watch.card, renewed: known.has(watch.id) });
        }
        setSaving(false);
    }

    async function remove(id: number) {
        setSaved(null);
        await watches.remove(id);
    }

    return (
        <div className='grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_15rem] lg:items-start lg:gap-6'>
            <div className='grid grid-cols-1 gap-3'>
                {/* mounted once the watches are in, to leave out those already watched */}
                {offer && data && (
                    <BulkAdd
                        key={offer.key}
                        intro={
                            offer.from === 'search' ? (
                                'Стежити за цими картами з пошуку? Напишемо, щойно котрась з’явиться, за будь-якою ціною; ціну можна змінити потім.'
                            ) : (
                                <>
                                    Карти зі списку
                                    {offer.title && <b> {offer.title}</b>}:
                                    виберіть, за якими стежити. Напишемо, щойно
                                    котрась з’явиться, за будь-якою ціною.
                                </>
                            )
                        }
                        cards={offer.cards}
                        watched={data.watches}
                        room={data.max - data.watches.length}
                        onAdd={watches.saveMany}
                        onDone={() => setOffer(null)}
                    />
                )}
                <form
                    onSubmit={add}
                    className='flex flex-col gap-2 sm:flex-row'
                >
                    <Input
                        value={card}
                        onChange={(e) => setCard(e.target.value)}
                        placeholder='Назва карти'
                        aria-label='Назва карти'
                        disabled={!data || full}
                        className='h-10 sm:flex-1'
                    />
                    <Input
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                        inputMode='numeric'
                        placeholder='Ціна до, ₴'
                        aria-label='Найвища ціна, гривень (необов’язково)'
                        aria-invalid={maxPrice === undefined}
                        disabled={!data || full}
                        className='h-10 sm:w-28'
                    />
                    <Button
                        type='submit'
                        size='lg'
                        disabled={
                            !data ||
                            full ||
                            saving ||
                            !card.trim() ||
                            maxPrice === undefined
                        }
                    >
                        {saving ? (
                            <Loader2 className='animate-spin' />
                        ) : (
                            <BellPlus />
                        )}
                        Стежити
                    </Button>
                </form>
                <ImportList
                    disabled={!data || full}
                    onCards={({ title, cards }) =>
                        setOffer((o) => ({
                            key: (o?.key ?? 0) + 1,
                            from: 'list',
                            title,
                            cards
                        }))
                    }
                />
                {error && <Notice tone='error'>{error}</Notice>}
                {saved && (
                    <Notice tone='ok'>
                        {saved.renewed
                            ? `Оновили стеження за «${saved.card}».`
                            : `Стежимо за «${saved.card}».`}
                    </Notice>
                )}
                {full && !error && (
                    <Notice>
                        У вас уже {plural(data!.max, CARDS)}: це максимум. Щоб
                        додати іншу, видаліть одну зі старих.
                    </Notice>
                )}

                {data === undefined ? (
                    <Loading />
                ) : data && data.watches.length > 0 ? (
                    <ul className='grid grid-cols-1 divide-y rounded-lg border bg-card'>
                        {data.watches.map((watch) => (
                            <WatchItem
                                key={watch.id}
                                watch={watch}
                                now={now}
                                onSave={(maxPrice) =>
                                    watches.save(watch.card, maxPrice)
                                }
                                onRemove={() => remove(watch.id)}
                            />
                        ))}
                    </ul>
                ) : (
                    data && (
                        <p className='rounded-lg border border-dashed px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground'>
                            Ви ще не стежите за жодною картою. Додайте її вище
                            або натисніть 🔔 біля карти в результатах пошуку.
                        </p>
                    )
                )}
            </div>

            {/* on phones its panels go under the list, except the bot's setup, which comes first until it's done */}
            <aside className='contents lg:grid lg:gap-3'>
                {data && (
                    <TelegramPanel
                        bot={data.bot}
                        reached={reached}
                        className={cn(!reached && 'max-lg:order-first')}
                    />
                )}
                <HowItWorks />
                <DeleteAccount />
            </aside>
        </div>
    );
}
