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

// On the search page `onTitleClick` reopens the card list, so the title doubles as a "back to the search" button;
// on the other pages the title links to the search.
export function SiteHeader({ onTitleClick }: { onTitleClick?: () => void }) {
    const title = (
        <>
            MTG UA Community <span className='text-primary'>Card Searcher</span>
        </>
    );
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
                    className='relative -top-0.5 size-11 rounded-[22%] shadow-[0_0_14px] shadow-primary/25 motion-safe:hover:animate-shake'
                />
                <h1 className='font-display text-2xl font-semibold leading-tight tracking-wide sm:text-3xl lg:text-4xl'>
                    {onTitleClick ? (
                        <button
                            type='button'
                            onClick={onTitleClick}
                            title='Змінити список карт'
                            className={TITLE_CLASS}
                        >
                            {title}
                        </button>
                    ) : (
                        <a href='/' className={TITLE_CLASS}>
                            {title}
                        </a>
                    )}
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
