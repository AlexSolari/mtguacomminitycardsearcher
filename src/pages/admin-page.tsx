import { Moderation } from '@/components/lists/moderation';
import { AccountLayout } from '@/components/layout/account-layout';
import { Loading, Notice } from '@/components/layout/page-layout';
import { SERVER_ERROR } from '@/lib/api-error';
import { useAccount } from '@/hooks/use-account';

// /admin: moderators (ADMIN_TELEGRAM_IDS) approve or reject submitted lists, and ban traders. Approving reads the
// list at once; approved lists can be read again on demand, all of them or the ones ticked. The search finds lists in
// any state, by seller, title or link, and shows them in place of the tab; on the "Користувачі" tab it finds users.
// The "Статистика" tab shows the most searched cards and those no shop had.
export function AdminPage() {
    const auth = useAccount();
    return (
        <AccountLayout page='/admin' title='Модерація списків' auth={auth}>
            {auth === undefined ? (
                <Loading />
            ) : auth === null ? (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            ) : auth.user?.admin ? (
                <Moderation />
            ) : (
                <Notice>
                    Ця сторінка лише для модераторів.{' '}
                    {!auth.user && (
                        <a href='/lists' className='text-primary underline'>
                            Увійти
                        </a>
                    )}
                </Notice>
            )}
        </AccountLayout>
    );
}
