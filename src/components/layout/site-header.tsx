import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import logo from '@/favicon.svg';
import { ShopBadge } from '@/components/shop-badge';
import { useGreasefangEasterEgg } from '@/components/layout/greasefang-easter-egg';
import { cn } from '@/lib/utils';
import { plural, SHOPS_LOCATIVE } from '@/shared/i18n';
import { SHOP_IDS, SHOP_INFO } from '@/shared/shops';

const TITLE_CLASS =
    'cursor-pointer rounded-lg outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-ring/50';

// One size on every page, 44px: as tall as the search's collapsed card list bar (its 32px button, 2×5px padding and
// 2×1px border), the row `SiteLogo` shares there. Change both together.
const LOGO_CLASS = 'size-11 rounded-[22%] shadow-[0_0_14px] shadow-primary/25';

// The header in full: the logo, the site's name and the shops. Shown where there's room for it: the landing page,
// and the account pages while signed out. Elsewhere the page puts `SiteLogo` beside its own first row.
export function SiteHeader() {
    const easterEgg = useGreasefangEasterEgg();
    return (
        <header className='flex flex-col items-center gap-3 text-center'>
            <div className='flex items-center justify-center gap-3'>
                {/* click → Greasefang easter egg; hovering warms up the card images first */}
                {/* the favicon doubles as the header logo, so the two always match */}
                <img
                    src={logo}
                    alt=''
                    onClick={easterEgg.play}
                    onPointerEnter={easterEgg.preload}
                    className={cn(
                        LOGO_CLASS,
                        'relative -top-0.5 motion-safe:hover:animate-shake'
                    )}
                />
                <h1 className='font-display text-2xl font-semibold leading-tight tracking-wide sm:text-3xl lg:text-4xl'>
                    <a href='/' className={TITLE_CLASS}>
                        MTG UA Community{' '}
                        <span className='text-primary'>Card Searcher</span>
                    </a>
                </h1>
            </div>
            <ShopListCollapsible />
            <p className='hidden flex-wrap items-center justify-center gap-x-3 gap-y-2 text-muted-foreground sm:flex'>
                Порівнюємо ціни в магазинах
                {SHOP_IDS.map((shop) => (
                    <ShopBadge
                        key={shop}
                        shop={shop}
                        link
                        className='rounded-full border bg-card/60 px-2.5 py-1 text-foreground'
                    />
                ))}
            </p>
            {easterEgg.show}
        </header>
    );
}

// The header cut down to its logo, linking to a fresh search, for pages whose content needs the room: the search's
// results and the signed-in account pages. The site's name is still the page's h1, for screen readers.
export function SiteLogo({ className }: { className?: string }) {
    return (
        <h1 className={cn('shrink-0', className)}>
            <a
                href='/'
                title='Новий пошук'
                className='block rounded-[22%] outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-ring/50'
            >
                <img
                    src={logo}
                    alt='MTG UA Community Card Searcher'
                    className={LOGO_CLASS}
                />
            </a>
        </h1>
    );
}

// How many icons the collapsed summary shows; the count in the text covers the rest.
const STACKED_ICONS = 4;

// On phones the shops' pills took five rows above the card list, so there they collapse
// into a count and a few stacked icons, opening a two-column list on tap.
function ShopListCollapsible() {
    const [open, setOpen] = useState(false);
    const listId = useId();
    return (
        <div className='flex w-full flex-col items-center gap-2 text-muted-foreground sm:hidden'>
            <button
                type='button'
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => setOpen((o) => !o)}
                className='inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
            >
                <span>
                    Порівнюємо ціни в{' '}
                    <span className='text-foreground underline decoration-dotted underline-offset-4'>
                        {plural(SHOP_IDS.length, SHOPS_LOCATIVE)}
                    </span>
                </span>
                <span className='inline-flex items-center gap-1'>
                    <span className='flex'>
                        {SHOP_IDS.slice(0, STACKED_ICONS).map((shop) => (
                            <img
                                key={shop}
                                src={SHOP_INFO[shop].icon}
                                alt=''
                                className='-ml-1.5 size-6 rounded-md bg-card object-contain ring-2 ring-background first:ml-0'
                            />
                        ))}
                    </span>
                    <ChevronDown
                        className={cn(
                            'size-4 transition-transform',
                            open && 'rotate-180'
                        )}
                    />
                </span>
            </button>
            {open && (
                <div
                    id={listId}
                    className='grid w-full grid-cols-2 gap-1 rounded-xl border bg-card/60 p-2'
                >
                    {SHOP_IDS.map((shop) => (
                        <ShopBadge
                            key={shop}
                            shop={shop}
                            link
                            className='rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-accent'
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
