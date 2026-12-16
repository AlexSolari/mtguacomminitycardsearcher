import {
    LoginFailureNotice,
    PrivacyNote,
    SignInButton
} from '@/components/account';
import { SearchStats } from '@/components/stats/search-stats';
import { AccountLayout } from '@/components/layout/account-layout';
import { Loading, Notice } from '@/components/layout/page-layout';
import { reloadIfSignedOut, SERVER_ERROR } from '@/lib/api-error';
import { useAccount } from '@/hooks/use-account';
import { useLoginFailure } from '@/hooks/use-login-failure';

// /stats, "Статистика": what the site's visitors search, for every signed-in user (ADR 0018). The rows say what was
// searched, never who (ADR 0016).
export function StatsPage() {
    const auth = useAccount();
    const loginFailure = useLoginFailure();
    return (
        <AccountLayout page='/stats' title='Статистика пошуків' auth={auth}>
            {loginFailure && <LoginFailureNotice reason={loginFailure} />}
            {auth === undefined ? (
                <Loading />
            ) : auth === null ? (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            ) : auth.user ? (
                <SearchStats onError={reloadIfSignedOut} />
            ) : (
                <section className='grid gap-4'>
                    <p className='leading-relaxed'>
                        Які карти шукають найчастіше, які набирають популярності
                        і яких немає в жодному магазині. Увійдіть через
                        Telegram, щоб побачити статистику.
                    </p>
                    <SignInButton enabled={auth.loginEnabled} next='/stats' />
                    <PrivacyNote />
                </section>
            )}
        </AccountLayout>
    );
}
