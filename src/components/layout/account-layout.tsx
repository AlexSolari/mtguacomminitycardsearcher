import type { ReactNode } from 'react';
import type { AuthState } from '@/shared/account';
import { SignOutButton } from '@/components/account';
import { PageLayout } from '@/components/layout/page-layout';
import { followInApp } from '@/lib/navigation';
import { cn } from '@/lib/utils';

export type AccountPage = '/watches' | '/lists' | '/admin';

const TABS: { page: AccountPage; label: string; admin?: boolean }[] = [
    { page: '/watches', label: 'Стежити за картами' },
    { page: '/lists', label: 'Мої списки' },
    { page: '/admin', label: 'Модерація', admin: true }
];

// The frame of the pages a signed-in user has (/watches, /lists, and /admin for moderators): once they're signed in,
// tabs between those pages take the title's place, with who they are and the way out beside them. Each tab is its own
// page (see frontend.tsx), switched in place without reloading the document. Signed out, or while asking, it's the
// page's title.
export function AccountLayout({
    page,
    title,
    auth,
    children
}: {
    page: AccountPage;
    title: string;
    auth: AuthState | null | undefined;
    children: ReactNode;
}) {
    const user = auth?.user;
    const heading = user && (
        <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b'>
            <nav
                aria-label='Розділи акаунта'
                className='flex max-w-full gap-x-4 overflow-x-auto sm:gap-x-5'
            >
                {TABS.filter((t) => !t.admin || user.admin).map((t) => (
                    <a
                        key={t.page}
                        href={t.page}
                        onClick={followInApp}
                        aria-current={t.page === page ? 'page' : undefined}
                        className={cn(
                            'shrink-0 border-b-2 pb-2 font-display text-base font-semibold tracking-wide whitespace-nowrap sm:text-xl',
                            t.page === page
                                ? 'border-primary text-foreground'
                                : 'border-transparent text-muted-foreground hover:text-foreground'
                        )}
                    >
                        {t.label}
                    </a>
                ))}
            </nav>
            <div className='flex min-w-0 items-center gap-2 pb-1 text-sm'>
                <p className='min-w-0 truncate'>
                    <b>{user.displayName}</b>{' '}
                    <span className='text-muted-foreground'>
                        @{user.username}
                    </span>
                </p>
                <SignOutButton />
            </div>
        </div>
    );
    return (
        <PageLayout title={title} heading={heading || undefined}>
            {children}
        </PageLayout>
    );
}
