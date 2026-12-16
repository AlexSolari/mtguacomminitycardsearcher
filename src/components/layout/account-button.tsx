import {
    useEffect,
    useId,
    useRef,
    useState,
    type PointerEvent as ReactPointerEvent
} from 'react';
import {
    BarChart3,
    Bell,
    ChevronDown,
    ListChecks,
    ShieldCheck,
    type LucideIcon
} from 'lucide-react';
import {
    MAX_NEXT_LENGTH,
    type AuthState,
    type CurrentUser
} from '@/shared/account';
import { SignOutButton } from '@/components/account';
import { TelegramIcon } from '@/components/icons';
import { useAccount } from '@/hooks/use-account';
import { followInApp } from '@/lib/navigation';
import { cn } from '@/lib/utils';

export type AccountPage = '/watches' | '/lists' | '/stats' | '/admin';

// The signed-in user's pages: the account pages' tabs (AccountLayout) and the account menu's links.
export const ACCOUNT_PAGES: {
    page: AccountPage;
    label: string;
    icon: LucideIcon;
    admin?: boolean;
}[] = [
    { page: '/watches', label: 'Стежити за картами', icon: Bell },
    { page: '/lists', label: 'Мої списки', icon: ListChecks },
    { page: '/stats', label: 'Статистика', icon: BarChart3 },
    { page: '/admin', label: 'Модерація', icon: ShieldCheck, admin: true }
];

export const pagesFor = (user: CurrentUser) =>
    ACCOUNT_PAGES.filter((p) => !p.admin || user.admin);

const FOCUS =
    'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

// The account at the right end of the logo's row (the search's results, the account pages), bare like the logo at
// its left. Signed out, "Увійти" signs in and comes back to this page with its query (the search's cards), or just
// its path when that's too long for the sign-in to carry (see returnPage); on phones it's just the icon. Signed in, a 44px avatar, the logo's size, opens a menu
// with who they are, their pages and the way out. Nothing while asking, nor when the server has no bot for signing in.
export function AccountButton({
    auth
}: {
    auth: AuthState | null | undefined;
}) {
    if (!auth) return null;
    if (auth.user) return <AccountMenu user={auth.user} />;
    if (!auth.loginEnabled) return null;
    return (
        <a
            href={`/api/auth/login?${new URLSearchParams({ next: returnHere() })}`}
            title='Увійти через Telegram'
            className={cn(
                'inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-1.5 text-sm font-semibold text-sky-600 transition-opacity hover:opacity-80 dark:text-sky-400',
                FOCUS
            )}
        >
            <TelegramIcon className='size-5' />
            <span className='max-sm:sr-only'>Увійти</span>
        </a>
    );
}

const returnHere = () => {
    const here = location.pathname + location.search;
    return here.length <= MAX_NEXT_LENGTH ? here : location.pathname;
};

// AccountButton for whoever is signed in. On the search page it's mounted only with results on screen, so the
// landing page doesn't ask.
export function SignedInAccountButton() {
    return <AccountButton auth={useAccount()} />;
}

// The user's Telegram photo, or the first letter of their name when they have none or it doesn't load (Telegram's
// links can expire before the next sign-in renews them). No referrer: Telegram's server needn't learn our pages.
function Avatar({ user }: { user: CurrentUser }) {
    const [failed, setFailed] = useState<string | null>(null);
    if (user.photoUrl && failed !== user.photoUrl)
        return (
            <img
                src={user.photoUrl}
                alt=''
                referrerPolicy='no-referrer'
                onError={() => setFailed(user.photoUrl)}
                className='size-full object-cover'
            />
        );
    // the first character, not the first UTF-16 unit, so a name starting with an emoji keeps it whole
    return (
        <span aria-hidden>
            {[...user.displayName][0]?.toUpperCase() ?? '@'}
        </span>
    );
}

// How long the menu stays open after a mouse leaves it, so a pointer cutting a corner on its way in doesn't close it.
const HOVER_CLOSE_MS = 200;

// A mouse opens it by hovering over the avatar and closes it by leaving both; a click on the avatar keeps it open.
// Touch and the keyboard toggle it with a tap or Enter, as they can't hover.
function AccountMenu({ user }: { user: CurrentUser }) {
    const [open, setOpen] = useState(false);
    const menuId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const pressedByMouse = useRef(false);

    const cancelClose = () => clearTimeout(closeTimer.current);
    useEffect(() => cancelClose, []);
    const onPointerEnter = (e: ReactPointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        cancelClose();
        setOpen(true);
    };
    const onPointerLeave = (e: ReactPointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        cancelClose();
        closeTimer.current = setTimeout(() => setOpen(false), HOVER_CLOSE_MS);
    };
    // a mouse click on an avatar already open by hovering mustn't close it again
    const onClick = () => {
        if (pressedByMouse.current) setOpen(true);
        else setOpen((o) => !o);
        pressedByMouse.current = false;
    };

    // closes on a click outside it, and on Escape, which gives the focus back to the button
    useEffect(() => {
        if (!open) return;
        const onPointerDown = (e: PointerEvent) => {
            if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            setOpen(false);
            buttonRef.current?.focus();
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [open]);

    return (
        <div
            ref={rootRef}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            className='relative shrink-0'
        >
            <button
                ref={buttonRef}
                type='button'
                aria-expanded={open}
                aria-controls={menuId}
                aria-label={`Акаунт ${user.displayName}`}
                onPointerDown={(e) =>
                    (pressedByMouse.current = e.pointerType === 'mouse')
                }
                onClick={onClick}
                className={cn(
                    'grid size-11 cursor-pointer place-items-center overflow-hidden rounded-full bg-primary/15 text-base font-bold text-primary ring-1 ring-primary/20 transition-[filter,background-color] ring-inset hover:bg-primary/25 hover:brightness-110',
                    open && 'bg-primary/25',
                    FOCUS
                )}
            >
                <Avatar user={user} />
            </button>
            {/* a chevron on the avatar's corner says it opens a menu; outside the button, which clips the photo */}
            <span
                aria-hidden
                className='pointer-events-none absolute -right-0.5 -bottom-0.5 grid size-4.5 place-items-center rounded-full border bg-card text-muted-foreground shadow-sm'
            >
                <ChevronDown
                    className={cn(
                        'size-3 transition-transform',
                        open && 'rotate-180'
                    )}
                />
            </span>
            {/* pt-2, not mt-2: the gap above the menu is part of it, so a mouse crossing it is still inside */}
            {open && (
                <div className='absolute top-full right-0 z-20 pt-2'>
                    <nav
                        id={menuId}
                        aria-label='Акаунт'
                        className='grid w-60 gap-0.5 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl shadow-black/20 animate-in fade-in duration-150'
                    >
                        <p className='min-w-0 border-b px-2.5 pt-1 pb-2 text-sm'>
                            <b className='block truncate'>{user.displayName}</b>
                            <span className='text-muted-foreground'>
                                @{user.username}
                            </span>
                        </p>
                        {pagesFor(user).map(({ page, label, icon: Icon }) => (
                            <a
                                key={page}
                                href={page}
                                onClick={(e) => {
                                    setOpen(false);
                                    followInApp(e);
                                }}
                                className='flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none hover:bg-accent focus-visible:bg-accent'
                            >
                                <Icon className='size-4 text-muted-foreground' />
                                {label}
                            </a>
                        ))}
                        <div className='border-t pt-1'>
                            <SignOutButton />
                        </div>
                    </nav>
                </div>
            )}
        </div>
    );
}
