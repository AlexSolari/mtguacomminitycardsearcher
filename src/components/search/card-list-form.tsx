import {
    Fragment,
    useRef,
    type Dispatch,
    type KeyboardEvent,
    type Ref,
    type SetStateAction
} from 'react';
import {
    AlertTriangle,
    FileCheck,
    Link2,
    Loader2,
    PanelLeftClose,
    Search,
    Upload
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatCardList, parseCardList } from '@/lib/decklist';
import { useDeckImport, type ImportNote } from '@/hooks/use-deck-import';
import { useListImport } from '@/hooks/use-list-import';
import { LIST_SOURCES, SourceName } from '@/components/list-source';
import { useFileDrop } from '@/hooks/use-file-drop';
import { MAX_CARDS_PER_REQUEST } from '@/shared/search-request';
import { CARDS, plural } from '@/shared/i18n';

const DECK_FILE_ACCEPT = '.txt,.dec,.dek,.csv,.mwDeck,text/plain,text/csv';

const PLACEHOLDER =
    'Lightning Bolt\nCounterspell\n\n…або вставте експорт колоди чи посилання на неї:\n4 Demonic Tutor\n1 Sol Ring (C21) 263\nhttps://moxfield.com/decks/…\n\n…або перетягніть сюди файл колоди';

// The card list: typed/pasted names, deck files picked with the "Файл" button or dropped onto the textarea, or links
// to lists on MTGGoldfish, Moxfield or ManaBox, which the server reads and their cards replace.
export function CardListForm({
    text,
    onTextChange,
    cardNames,
    links,
    submitting,
    onSearch,
    onCollapse,
    textareaRef
}: {
    text: string;
    onTextChange: Dispatch<SetStateAction<string>>;
    cardNames: string[];
    links: string[]; // URLs found in the text: lists to import; the search leaves them out
    submitting: boolean;
    onSearch: () => void;
    onCollapse?: () => void; // shows the "fold" button (once there are results to make room for)
    textareaRef?: Ref<HTMLTextAreaElement>;
}) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const deckImport = useDeckImport((cards) =>
        onTextChange(formatCardList(cards))
    );
    const listImport = useListImport(onTextChange);
    // starting one import clears the other's message, so the one shown is always the latest's
    const importFiles = (files: FileList) => {
        listImport.clearNote();
        deckImport.importFiles(files);
    };
    const importLinks = (toImport: string[]) => {
        deckImport.clearNote();
        listImport.importLinks(toImport);
    };
    const drop = useFileDrop(importFiles);
    const note = listImport.note ?? deckImport.note;
    const tooMany = cardNames.length > MAX_CARDS_PER_REQUEST;

    function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSearch();
        }
    }

    return (
        <form
            id='card-list-form'
            onSubmit={(e) => {
                e.preventDefault();
                onSearch();
            }}
            className='flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-2xl shadow-black/10 dark:shadow-black/30'
        >
            <div className='flex items-center justify-between gap-2'>
                <label htmlFor='card-list' className='text-sm font-semibold'>
                    Список карт
                </label>
                <div className='flex items-center gap-2'>
                    <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground'
                        onClick={() => fileInputRef.current?.click()}
                        title='Завантажити файл колоди (.txt, .dec, .dek, .csv)'
                    >
                        <Upload className='size-3.5' />
                        Файл
                    </Button>
                    <input
                        ref={fileInputRef}
                        type='file'
                        accept={DECK_FILE_ACCEPT}
                        multiple
                        hidden
                        onChange={(e) => {
                            if (e.target.files?.length)
                                importFiles(e.target.files);
                            e.target.value = ''; // allow re-selecting the same file
                        }}
                    />
                    <span className='rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground'>
                        {plural(cardNames.length, CARDS)}
                    </span>
                    {onCollapse && (
                        <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='size-7 p-0 text-muted-foreground hover:text-foreground'
                            onClick={onCollapse}
                            title='Згорнути список'
                            aria-label='Згорнути список'
                            aria-expanded
                        >
                            <PanelLeftClose className='size-4' />
                        </Button>
                    )}
                </div>
            </div>

            <div className='relative' {...drop.handlers}>
                <Textarea
                    ref={textareaRef}
                    id='card-list'
                    value={text}
                    onChange={(e) => {
                        onTextChange(e.target.value);
                        deckImport.clearNote();
                        listImport.clearNote();
                    }}
                    // a pasted list link is read at once; its cards replace it once the paste is in the text
                    onPaste={(e) => {
                        const pasted = parseCardList(
                            e.clipboardData.getData('text')
                        ).links;
                        if (pasted.length > 0) importLinks(pasted);
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder={PLACEHOLDER}
                    spellCheck={false}
                    // a paler example (see --placeholder in index.css), so it doesn't read as a list already typed in
                    className='min-h-[15.5em] max-h-[55vh] resize-none bg-background/50 font-mono text-sm leading-relaxed placeholder:text-placeholder'
                />
                {drop.dragging && <DropOverlay />}
            </div>

            {note && <ImportNoteMessage note={note} />}
            {(links.length > 0 || listImport.importing) && (
                <ListLinksNotice
                    count={links.length}
                    importing={listImport.importing}
                    onImport={() => importLinks(links)}
                />
            )}
            {tooMany && <TooManyCardsNotice count={cardNames.length} />}

            <Button
                type='submit'
                disabled={cardNames.length === 0 || tooMany}
                className='h-11 font-semibold'
            >
                {/* still clickable while searching: it restarts the search with the edited list */}
                {submitting ? <Loader2 className='animate-spin' /> : <Search />}
                {submitting ? 'Шукати заново' : 'Шукати в магазинах'}
            </Button>
            <SearchHint />
        </form>
    );
}

function DropOverlay() {
    return (
        <div className='pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-primary bg-background text-center animate-in fade-in duration-150'>
            <Upload className='size-7 text-primary' />
            <p className='text-sm font-semibold'>
                Відпустіть, щоб імпортувати колоду
            </p>
            <p className='text-xs text-muted-foreground'>
                .txt · .dec · .dek (MTGO) · .csv
            </p>
        </div>
    );
}

function ImportNoteMessage({ note }: { note: ImportNote }) {
    return (
        <p
            className={cn(
                'flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
                note.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-destructive/30 bg-destructive/10 text-destructive'
            )}
        >
            {note.ok ? (
                <FileCheck className='size-4 shrink-0' />
            ) : (
                <AlertTriangle className='size-4 shrink-0' />
            )}
            {note.text}
        </p>
    );
}

function ListLinksNotice({
    count,
    importing,
    onImport
}: {
    count: number;
    importing: boolean;
    onImport: () => void;
}) {
    return (
        <div className='flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2.5 text-xs leading-relaxed text-foreground'>
            {importing ? (
                <Loader2 className='size-4 shrink-0 animate-spin text-primary' />
            ) : (
                <Link2 className='size-4 shrink-0 text-primary' />
            )}
            <p className='flex-1'>
                {importing ? (
                    'Читаємо список…'
                ) : (
                    <>
                        {count === 1
                            ? 'Посилання на список'
                            : 'Посилання на списки'}{' '}
                        <SourceList /> можна імпортувати: карти стануть на{' '}
                        {count === 1 ? 'його' : 'їхнє'} місце. Інші посилання
                        пошук пропускає.
                    </>
                )}
            </p>
            {!importing && (
                <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-7 px-2 text-xs'
                    onClick={onImport}
                >
                    Імпортувати
                </Button>
            )}
        </div>
    );
}

function TooManyCardsNotice({ count }: { count: number }) {
    return (
        <p className='flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive'>
            <AlertTriangle className='size-4 shrink-0' />У списку{' '}
            {plural(count, CARDS)}, а один пошук вміщує до{' '}
            {MAX_CARDS_PER_REQUEST}. Розбийте список на кілька пошуків.
        </p>
    );
}

function Kbd({ children }: { children: string }) {
    return (
        <kbd className='rounded border bg-muted px-1.5 py-0.5 font-sans text-xs'>
            {children}
        </kbd>
    );
}

// The sources, each with its icon: "MTGGoldfish, Moxfield чи ManaBox".
function SourceList() {
    return LIST_SOURCES.map((source, i) => (
        <Fragment key={source}>
            {i > 0 && (i === LIST_SOURCES.length - 1 ? ' чи ' : ', ')}
            <SourceName source={source} />
        </Fragment>
    ));
}

// What the list takes, under the search button: names and exports, files, and list links with their sites' icons.
function SearchHint() {
    return (
        <div className='grid gap-1 text-center text-xs text-muted-foreground'>
            <p>
                Назви карт по одній у рядку, або файл колоди (.txt, .dec, .dek,
                .csv).
            </p>
            <p>
                Посилання на список <SourceList /> — карти з нього завантажаться
                самі.
            </p>
            {/* no keyboard shortcut on a touch screen */}
            <p className='pointer-coarse:hidden'>
                <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> — пошук
            </p>
        </div>
    );
}
