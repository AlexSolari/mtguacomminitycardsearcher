// The account traders (/lists) and card watchers (/watches) sign in to: signing in, who they are, what's stored about
// them, and deleting it.
import { useState } from 'react';
import { LogOut, UserX } from 'lucide-react';
import type { LoginFailure } from '@/shared/account';
import { TelegramIcon } from '@/components/icons';
import { Notice } from '@/components/layout/page-layout';
import { SERVER_ERROR } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import { deleteAccount, logout } from '@/lib/account-api';

const LOGIN_FAILURES: Record<LoginFailure, string> = {
    cancelled: 'Вхід скасовано.',
    expired: 'Вхід не завершився вчасно. Спробуйте ще раз.',
    failed: 'Не вдалося увійти через Telegram. Спробуйте ще раз трохи згодом.',
    'no-username':
        'У вашому акаунті Telegram немає імені користувача (@username). Додайте його в налаштуваннях Telegram і увійдіть знову.',
    banned: 'Ваш акаунт заблоковано.',
    busy: 'Забагато спроб входу. Спробуйте ще раз за кілька хвилин.'
};

// Why the last sign-in failed (useLoginFailure).
export function LoginFailureNotice({ reason }: { reason: LoginFailure }) {
    return <Notice tone='error'>{LOGIN_FAILURES[reason]}</Notice>;
}

// Sign-in with Telegram, coming back to `next` (a path the server accepts, see returnPage), else to /lists.
// `enabled` is false when the server has no bot configured.
export function SignInButton({
    enabled,
    next
}: {
    enabled: boolean;
    next?: string;
}) {
    if (!enabled) return <Notice>Вхід тимчасово недоступний.</Notice>;
    const href = next
        ? `/api/auth/login?${new URLSearchParams({ next })}`
        : '/api/auth/login';
    return (
        <Button asChild size='lg' className='justify-self-start'>
            <a href={href}>
                <TelegramIcon className='size-5' />
                Увійти через Telegram
            </a>
        </Button>
    );
}

export function SignOutButton() {
    const [leaving, setLeaving] = useState(false);
    const signOut = () => {
        setLeaving(true);
        logout()
            .catch(() => {})
            .finally(() => location.reload());
    };
    return (
        <Button variant='ghost' size='sm' onClick={signOut} disabled={leaving}>
            <LogOut />
            Вийти
        </Button>
    );
}

// What signing in stores, and how to remove it. One account serves both pages, so it says what either keeps.
export function PrivacyNote({ signedIn = false }: { signedIn?: boolean }) {
    return (
        <p className='text-xs leading-relaxed text-muted-foreground'>
            Що ми зберігаємо: ваш Telegram id, ім’я та @username, посилання на
            фото профілю (його бачите лише ви), посилання на ваші списки й карти
            з них (ім’я та @username бачать покупці поруч із вашими картами), а
            також карти, за якими ви стежите (їх бачать лише модератори). Cookie
            ставимо лише для входу. Видалити все можна будь-коли
            {signedIn ? ' кнопкою нижче' : ' після входу'}.
        </p>
    );
}

// Deletes the account with its lists and watches, after asking: there's no undo.
export function DeleteAccount() {
    const [deleting, setDeleting] = useState(false);
    const [failed, setFailed] = useState(false);
    const remove = async () => {
        if (
            !confirm(
                'Видалити акаунт? Ваші списки зникнуть із пошуку, стеження за картами припиниться, а дані про вас буде стерто. Це не можна скасувати.'
            )
        )
            return;
        setDeleting(true);
        setFailed(false);
        try {
            await deleteAccount();
            location.reload();
        } catch {
            setFailed(true);
            setDeleting(false);
        }
    };
    return (
        <section className='grid gap-2 border-t pt-4'>
            <PrivacyNote signedIn />
            <Button
                variant='ghost'
                size='sm'
                onClick={remove}
                disabled={deleting}
                className='justify-self-start text-destructive hover:text-destructive'
            >
                <UserX />
                Видалити акаунт
            </Button>
            {failed && <Notice tone='error'>{SERVER_ERROR}</Notice>}
        </section>
    );
}
