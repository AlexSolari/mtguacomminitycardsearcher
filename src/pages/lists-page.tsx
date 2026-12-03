import {
    LoginFailureNotice,
    PrivacyNote,
    SignInButton
} from '@/components/account';
import { TraderLists } from '@/components/lists/trader-lists';
import { AccountLayout } from '@/components/layout/account-layout';
import { Loading, Notice } from '@/components/layout/page-layout';
import { SERVER_ERROR } from '@/lib/api-error';
import { useAccount } from '@/hooks/use-account';
import { useLoginFailure } from '@/hooks/use-login-failure';

// /lists, "Мої списки": traders sign in with Telegram and add their MTGGoldfish, ManaBox or Moxfield lists, which show in
// search once a moderator approves them. The sign-in comes back here, with ?login=<reason> when it failed.
export function ListsPage() {
    const auth = useAccount();
    const loginFailure = useLoginFailure();

    return (
        <AccountLayout page='/lists' title='Списки продавців' auth={auth}>
            {loginFailure && <LoginFailureNotice reason={loginFailure} />}
            {auth === undefined ? (
                <Loading />
            ) : auth === null ? (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            ) : auth.user ? (
                <TraderLists />
            ) : (
                <SignIn enabled={auth.loginEnabled} />
            )}
        </AccountLayout>
    );
}

function SignIn({ enabled }: { enabled: boolean }) {
    return (
        <section className='grid gap-4'>
            <p className='leading-relaxed'>
                Продаєте карти в Telegram-групах? Додайте свій список із{' '}
                <b>MTGGoldfish</b>, <b>ManaBox</b> або <b>Moxfield</b>: після
                перевірки модератором карти з нього з’являться в результатах
                пошуку разом із вашим Telegram, щоб покупці могли вам написати.
                Акаунт Telegram має мати @username: без нього покупці не зможуть
                вам написати.
            </p>
            <SignInButton enabled={enabled} />
            <PrivacyNote />
        </section>
    );
}
