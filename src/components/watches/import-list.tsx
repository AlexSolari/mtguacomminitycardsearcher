import { useState, type FormEvent } from 'react';
import { ListPlus, Loader2 } from 'lucide-react';
import type { ImportedCards, WatchImportError } from '@/shared/watches';
import { Notice, SERVER_ERROR } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, importWatchList } from '@/lib/account-api';

const IMPORT_ERRORS: Record<WatchImportError, string> = {
    'invalid-link':
        'Це не посилання на список MTGGoldfish, Moxfield чи ManaBox.',
    'too-soon': 'Зачекайте пів хвилини перед наступним списком.',
    'not-found':
        'Такого списку немає: можливо, його видалили чи зробили приватним.',
    unreadable: 'Не вдалося прочитати список із цієї сторінки.',
    'too-large': 'Список завеликий.',
    unavailable: 'Сайт зі списком не відповів. Спробуйте ще раз трохи згодом.'
};

// Cards to watch from a list on the sites /lists takes: the server reads it and answers its cards, which go to
// `onCards` for the user to pick (BulkAdd). Folded into one button until it's wanted.
export function ImportList({
    disabled,
    onCards
}: {
    disabled: boolean;
    onCards: (list: ImportedCards) => void;
}) {
    const [open, setOpen] = useState(false);
    const [link, setLink] = useState('');
    const [reading, setReading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (!open)
        return (
            <Button
                variant='ghost'
                size='sm'
                className='justify-self-start text-muted-foreground'
                onClick={() => setOpen(true)}
                disabled={disabled}
            >
                <ListPlus />
                Додати карти зі списку MTGGoldfish, Moxfield чи ManaBox
            </Button>
        );

    async function read(e: FormEvent) {
        e.preventDefault();
        if (!link.trim() || reading) return;
        setReading(true);
        setError(null);
        try {
            onCards(await importWatchList(link.trim()));
            setLink('');
            setOpen(false);
        } catch (err) {
            if (err instanceof ApiError && err.status === 401)
                location.reload();
            setError(
                err instanceof ApiError &&
                    err.code !== null &&
                    Object.hasOwn(IMPORT_ERRORS, err.code)
                    ? IMPORT_ERRORS[err.code as WatchImportError]
                    : SERVER_ERROR
            );
        }
        setReading(false);
    }

    return (
        <form onSubmit={read} className='grid gap-2'>
            <div className='flex flex-col gap-2 sm:flex-row'>
                <Input
                    autoFocus
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    placeholder='https://www.moxfield.com/decks/…'
                    aria-label='Посилання на список MTGGoldfish, Moxfield чи ManaBox'
                    className='h-10 sm:flex-1'
                />
                <Button
                    type='submit'
                    size='lg'
                    variant='outline'
                    disabled={!link.trim() || reading}
                >
                    {reading ? (
                        <Loader2 className='animate-spin' />
                    ) : (
                        <ListPlus />
                    )}
                    Прочитати список
                </Button>
                <Button
                    type='button'
                    size='lg'
                    variant='ghost'
                    onClick={() => {
                        setOpen(false);
                        setError(null);
                    }}
                    disabled={reading}
                >
                    Скасувати
                </Button>
            </div>
            {error && <Notice tone='error'>{error}</Notice>}
        </form>
    );
}
