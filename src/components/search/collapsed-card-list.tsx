import type { Ref } from 'react';
import { Pencil } from 'lucide-react';
import { CARDS, plural } from '@/shared/i18n';

// The card list folded into a one-line bar after a search, so results get the full width.
// The whole bar is the button that reopens the list; "Змінити" is its right-hand segment, just its most visible part.
// min-w-0 lets it shrink beside the logo and the account button: the names don't wrap, so without it the bar is
// as wide as all of them, and a long list pushed the row, and the page, past the screen's edge.
// Where the bar is narrow (a phone, more so with the account button beside it), the label goes, then the word on the
// segment, so the count and the first names fit: by the bar's own width (@container), not the screen's. Both stay for
// screen readers.
// It's 44px tall (h-11), as the site's logo beside it (LOGO_CLASS in site-header.tsx); change both together.
export function CollapsedCardList({
    cardNames,
    onExpand,
    ref
}: {
    cardNames: string[];
    onExpand: () => void;
    ref?: Ref<HTMLButtonElement>;
}) {
    return (
        <button
            ref={ref}
            type='button'
            onClick={onExpand}
            // no aria-controls: while this bar shows, the list's form isn't on the page for it to point at
            aria-expanded={false}
            title='Змінити список карт'
            className='group @container flex h-11 w-full min-w-0 cursor-pointer items-stretch rounded-2xl border bg-card text-left shadow-2xl shadow-black/10 dark:shadow-black/30 transition-colors animate-in fade-in duration-300 outline-none hover:border-primary/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50'
        >
            <span className='flex min-w-0 flex-1 items-center gap-3 px-3 @sm:px-4'>
                <span className='sr-only shrink-0 text-sm font-semibold @sm:not-sr-only'>
                    Список карт
                </span>
                <span className='shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground'>
                    {plural(cardNames.length, CARDS)}
                </span>
                <span
                    className='min-w-0 flex-1 truncate text-sm text-muted-foreground'
                    title={cardNames.join('\n')}
                >
                    {cardNames.join(' · ')}
                </span>
            </span>
            {/* -m-px: the segment's border lies over the bar's, so its right end keeps an outline */}
            <span className='-my-px -mr-px inline-flex shrink-0 items-center gap-1.5 rounded-r-2xl border border-primary/20 bg-primary/15 px-4 text-xs font-semibold text-primary transition-colors group-hover:bg-primary-fill group-hover:text-primary-foreground'>
                <Pencil className='size-3.5' />
                <span className='sr-only @[15rem]:not-sr-only'>Змінити</span>
            </span>
        </button>
    );
}
