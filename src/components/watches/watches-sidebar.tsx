// The side of /watches: whether the bot can write to the user, and how watching works. Beside the
// list on wide screens, under it on phones (the bot's setup above it, until the bot is known to reach them).
import { useState, type ReactNode } from 'react';
import { CheckCircle2, Loader2, Send } from 'lucide-react';
import {
    CHECK_EVERY_HOURS,
    WATCH_DAYS,
    type TestMessageError
} from '@/shared/watches';
import { DAYS, HOURS, plural } from '@/shared/i18n';
import { TelegramIcon } from '@/components/icons';
import { Notice } from '@/components/layout/page-layout';
import { Button } from '@/components/ui/button';
import { sendTestMessage } from '@/lib/account-api';
import { ApiError, reloadIfSignedOut, SERVER_ERROR } from '@/lib/api-error';
import { cn } from '@/lib/utils';

type Outcome = 'sent' | TestMessageError | 'error';

function Panel({
    className,
    children
}: {
    className?: string;
    children: ReactNode;
}) {
    return (
        <section
            className={cn(
                'grid gap-2 rounded-lg border bg-card px-4 py-3 text-sm',
                className
            )}
        >
            {children}
        </section>
    );
}

// The bot can write only to someone who has pressed Start in it, and the server can't tell whether they have. Until
// it's known to reach them (a test message went through, or it has written about a card), the panel asks them to
// open it and test; after that it's a line saying it works. `bot` null: the server has no bot.
export function TelegramPanel({
    bot,
    reached,
    className
}: {
    bot: string | null;
    reached: boolean;
    className?: string;
}) {
    const [sending, setSending] = useState(false);
    const [outcome, setOutcome] = useState<Outcome | null>(null);

    if (!bot)
        return (
            <Notice tone='error'>
                Сповіщення тимчасово не працюють. Карти, які ви додасте,
                збережуться, але повідомлень поки не буде.
            </Notice>
        );

    async function test() {
        setSending(true);
        setOutcome(null);
        try {
            await sendTestMessage();
            setOutcome('sent');
        } catch (err) {
            if (!reloadIfSignedOut(err))
                setOutcome(
                    err instanceof ApiError && err.code !== null
                        ? (err.code as TestMessageError)
                        : 'error'
                );
        }
        setSending(false);
    }

    const ok = reached || outcome === 'sent';
    const botLink = (
        <a
            href={`https://t.me/${bot}`}
            target='_blank'
            rel='noreferrer'
            className='font-medium underline underline-offset-2'
        >
            @{bot}
        </a>
    );
    return (
        <Panel className={cn(!ok && 'border-primary/40', className)}>
            {ok ? (
                <p className='flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-400'>
                    <CheckCircle2 className='size-4' />
                    Бот може вам писати
                </p>
            ) : (
                <p className='flex items-center gap-2 font-semibold'>
                    <TelegramIcon className='size-4' />
                    Сповіщення в Telegram
                </p>
            )}
            <p className='leading-relaxed text-muted-foreground'>
                {ok ? (
                    <>Пишемо від {botLink}.</>
                ) : (
                    <>
                        Відкрийте {botLink} і натисніть «Start» («Почати»),
                        інакше бот не зможе вам написати. Потім надішліть пробне
                        повідомлення.
                    </>
                )}
            </p>
            <div className='flex flex-wrap gap-2'>
                {!ok && (
                    <Button asChild size='sm'>
                        <a
                            href={`https://t.me/${bot}`}
                            target='_blank'
                            rel='noreferrer'
                        >
                            <TelegramIcon className='size-4' />
                            Відкрити бота
                        </a>
                    </Button>
                )}
                <Button
                    variant='outline'
                    size='sm'
                    onClick={test}
                    disabled={sending}
                >
                    {sending ? <Loader2 className='animate-spin' /> : <Send />}
                    Пробне повідомлення
                </Button>
            </div>
            {outcome === 'sent' && (
                <Notice tone='ok'>
                    Надіслали. Якщо воно прийшло, сповіщення теж прийдуть.
                </Notice>
            )}
            {outcome === 'not-started' && (
                <Notice tone='error'>
                    Бот не може вам написати. Відкрийте {botLink}, натисніть
                    «Start» і спробуйте ще раз.
                </Notice>
            )}
            {outcome === 'too-soon' && (
                <Notice>Зачекайте пів хвилини перед наступною спробою.</Notice>
            )}
            {(outcome === 'unavailable' ||
                outcome === 'notifications-off' ||
                outcome === 'error') && (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            )}
        </Panel>
    );
}

export function HowItWorks() {
    return (
        <Panel>
            <h3 className='font-semibold'>Як це працює</h3>
            <ul className='grid list-disc gap-1 pl-4 leading-relaxed text-muted-foreground'>
                <li>
                    Шукаємо ваші карти в усіх магазинах і списках гравців кожні{' '}
                    {plural(CHECK_EVERY_HOURS, HOURS)}, у Magic World —
                    щогодини.
                </li>
                <li>
                    Пишемо лише про нові пропозиції, кожну один раз. Ціна «до»
                    відсіює дорожчі.
                </li>
                <li>
                    Стеження діє {plural(WATCH_DAYS, DAYS)}; поновіть його, якщо
                    ще шукаєте карту.
                </li>
            </ul>
        </Panel>
    );
}
