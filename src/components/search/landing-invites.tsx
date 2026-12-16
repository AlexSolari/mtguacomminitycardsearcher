import type { ComponentType, ReactNode } from 'react';
import { ArrowRight, BarChart3, Store } from 'lucide-react';
import { TelegramIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';

// On the landing page, under the card list: the site's two other features, side by side on wide screens.
// The search statistics (/stats, for anyone signed in), and traders' lists (/lists) for people who sell in Telegram
// groups, whose cards then show in search under "Гравці". Sellers who already have an account sign in straight away:
// the sign-in comes back to /lists. Card watches are offered where they're needed instead: on a search's results,
// for the cards no shop has.
export function LandingInvites() {
    return (
        <div className='grid w-full max-w-2xl gap-3 sm:grid-cols-2'>
            <Invite
                icon={BarChart3}
                title='Що шукають інші?'
                action={{ href: '/stats', label: 'Статистика пошуків' }}
            >
                Найпопулярніші карти, їхні пошуки за днями та карти, яких немає
                в жодному магазині. Відкрито всім, хто увійшов через Telegram.
            </Invite>
            <Invite
                icon={Store}
                title='Продаєте карти в Telegram?'
                action={{ href: '/lists', label: 'Додати список' }}
                footer={
                    <>
                        Уже маєте акаунт?{' '}
                        <a
                            href='/api/auth/login'
                            className='inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline'
                        >
                            <TelegramIcon className='size-3.5' />
                            Увійти через Telegram
                        </a>
                    </>
                }
            >
                Додайте свій список — покупці знайдуть ваші карти тут, поруч із
                магазинами.
            </Invite>
        </div>
    );
}

function Invite({
    icon: Icon,
    title,
    action,
    footer,
    children
}: {
    icon: ComponentType<{ className?: string }>;
    title: string;
    action: { href: string; label: string };
    footer?: ReactNode;
    children: ReactNode;
}) {
    return (
        <section className='flex flex-col gap-2 rounded-xl border border-dashed bg-card/50 p-4 sm:p-5'>
            <h2 className='flex items-center gap-2 font-semibold'>
                <Icon className='size-5 shrink-0 text-primary' />
                {title}
            </h2>
            <p className='text-sm leading-relaxed text-muted-foreground'>
                {children}
            </p>
            {/* leading-relaxed like the text above, so the lines keep one rhythm */}
            {footer && (
                <p className='text-sm leading-relaxed text-muted-foreground'>
                    {footer}
                </p>
            )}
            {/* the buttons line up at the bottom, whatever the text above them, and always sit 16px (the gap and
                pt-2) below it: mt-auto alone left them 8px under the text in the taller card */}
            <div className='mt-auto pt-2'>
                <Button asChild variant='outline' size='sm'>
                    <a href={action.href}>
                        {action.label}
                        <ArrowRight />
                    </a>
                </Button>
            </div>
        </section>
    );
}
