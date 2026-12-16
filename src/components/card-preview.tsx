import {
    useEffect,
    useRef,
    useState,
    type FocusEvent,
    type PointerEvent as ReactPointerEvent,
    type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, ImageOff } from 'lucide-react';
import { scryfallImage, scryfallPage } from '@/lib/scryfall';
import { cn } from '@/lib/utils';

// Scryfall's normal image, 488×680, at half size
const WIDTH = 244;
const HEIGHT = 340;
const GAP = 12;
const MARGIN = 8;

// Where the preview goes: beside the anchor, on its right unless that runs off the screen, kept within the window
function place(anchor: DOMRect) {
    const right = anchor.right + GAP;
    const left =
        right + WIDTH <= window.innerWidth - MARGIN
            ? right
            : Math.max(MARGIN, anchor.left - GAP - WIDTH);
    const top = Math.min(
        Math.max(MARGIN, anchor.top + anchor.height / 2 - HEIGHT / 2),
        window.innerHeight - HEIGHT - MARGIN
    );
    return { left, top: Math.max(MARGIN, top) };
}

// A card's name (`children`, usually a link) with a link to its Scryfall page beside it. A mouse over either, or the
// keyboard's focus on either, shows the card's image from Scryfall, for cards one can't see otherwise (a search no
// shop answered shows no picture). Touch can't hover, so it has the Scryfall link.
export function CardPreview({
    card,
    children
}: {
    card: string;
    children: ReactNode;
}) {
    const ref = useRef<HTMLSpanElement>(null);
    const [at, setAt] = useState<{ left: number; top: number } | null>(null);
    const show = () => setAt(place(ref.current!.getBoundingClientRect()));
    const hide = () => setAt(null);

    // fixed to where the name was, so a scroll would leave it behind
    useEffect(() => {
        if (!at) return;
        const opts = { capture: true, passive: true } as const;
        window.addEventListener('scroll', hide, opts);
        return () => window.removeEventListener('scroll', hide, opts);
    }, [at !== null]);

    const onPointerEnter = (e: ReactPointerEvent) => {
        if (e.pointerType === 'mouse') show();
    };
    const onPointerLeave = (e: ReactPointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        const focused = document.activeElement;
        if (!(ref.current!.contains(focused) && focusVisible(focused))) hide();
    };
    // a click focuses the link too; only the keyboard's focus shows the image, or it would stay after the mouse left
    const onFocus = (e: FocusEvent) => {
        if (focusVisible(e.target)) show();
    };

    return (
        <span
            ref={ref}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            onFocus={onFocus}
            onBlur={hide}
            className='inline-flex items-center gap-1.5'
        >
            {children}
            <a
                href={scryfallPage(card)}
                target='_blank'
                rel='noopener noreferrer'
                aria-label={`${card} на Scryfall`}
                title='Відкрити на Scryfall'
                className='shrink-0 rounded-sm text-muted-foreground/70 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50'
            >
                <ExternalLink aria-hidden className='size-3.5' />
            </a>
            {at && createPortal(<Preview card={card} at={at} />, document.body)}
        </span>
    );
}

// The image, fixed at `at`. Its frame pulses until the image comes, and shows the card's name if Scryfall has none.
// Loaded at once, unlike CardImage's, as it's on the screen. aria-hidden, as the name beside it says it all.
function Preview({
    card,
    at
}: {
    card: string;
    at: { left: number; top: number };
}) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    return (
        <div
            aria-hidden
            data-testid='card-preview'
            style={{ ...at, width: WIDTH, height: HEIGHT }}
            className={cn(
                'pointer-events-none fixed z-50 overflow-hidden rounded-[4.75%/3.5%] bg-muted shadow-xl shadow-black/30 animate-in fade-in duration-150',
                !loaded && !failed && 'motion-safe:animate-pulse'
            )}
        >
            {failed ? (
                <div className='flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground'>
                    <ImageOff className='size-6 opacity-60' />
                    {card}
                </div>
            ) : (
                <img
                    src={scryfallImage(card, 'normal')}
                    alt=''
                    onLoad={() => setLoaded(true)}
                    onError={() => setFailed(true)}
                    className={cn(
                        'size-full object-cover',
                        !loaded && 'invisible'
                    )}
                />
            )}
        </div>
    );
}

// Whether the element has the keyboard's focus, as browsers draw focus rings; false where `:focus-visible` is unknown
function focusVisible(el: EventTarget | null) {
    try {
        return el instanceof Element && el.matches(':focus-visible');
    } catch {
        return false;
    }
}
