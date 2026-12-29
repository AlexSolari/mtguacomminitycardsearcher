import type { ComponentType } from 'react';
import { Bell, Heart, Store } from 'lucide-react';
import { GithubIcon, TelegramIcon, type IconProps } from '@/components/icons';
import { ThemeToggle } from '@/components/layout/theme-toggle';
import { useSupport } from '@/hooks/use-support';

const CONTACTS: {
    label: string;
    href: string;
    icon: ComponentType<IconProps>;
}[] = [
    {
        label: 'CheeseSolari',
        href: 'https://t.me/CheeseSolari',
        icon: TelegramIcon
    },
    {
        label: 'Повідомити про помилку',
        href: 'https://github.com/AlexSolari/mtguacomminitycardsearcher/issues',
        icon: GithubIcon
    }
];

// Wide screens: name on the left, then contacts and the theme toggle on the right.
// Phones: the links, centred, with the theme toggle under them. The name is left out there: beside the toggle it
// wrapped onto three lines, and the header above already says it.
export function SiteFooter() {
    const support = useSupport();
    return (
        <footer className='mt-auto flex flex-col items-center gap-3 border-t pt-4 text-sm text-muted-foreground sm:flex-row sm:gap-x-5'>
            <p className='hidden sm:mr-auto sm:block'>
                MTG UA Community Card Searcher
            </p>
            <nav
                aria-label='Посилання'
                className='flex flex-wrap items-center justify-center gap-x-5 gap-y-2'
            >
                {/* where buyers ask to hear when a card turns up (and sign in) */}
                <a
                    href='/watches'
                    className='inline-flex items-center gap-1.5 transition-colors hover:text-primary'
                >
                    <Bell className='size-4' />
                    Стежити за картами
                </a>
                {/* where traders add their lists (and sign in) */}
                <a
                    href='/lists'
                    className='inline-flex items-center gap-1.5 transition-colors hover:text-primary'
                >
                    <Store className='size-4' />
                    Для продавців
                </a>
                {CONTACTS.map(({ label, href, icon: Icon }) => (
                    <a
                        key={href}
                        href={href}
                        target='_blank'
                        rel='noopener noreferrer'
                        className='inline-flex items-center gap-1.5 transition-colors hover:text-primary'
                    >
                        <Icon className='size-4' />
                        {label}
                    </a>
                ))}
                {/* only when there's a card or a link to donate to */}
                {support && (
                    <a
                        href='/support'
                        className='inline-flex items-center gap-1.5 transition-colors hover:text-primary'
                    >
                        <Heart className='size-4' />
                        Підтримати проєкт
                    </a>
                )}
            </nav>
            <ThemeToggle />
        </footer>
    );
}
