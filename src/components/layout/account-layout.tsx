import type { ReactNode } from 'react';
import type { AuthState } from '@/shared/account';
import {
    AccountButton,
    pagesFor,
    type AccountPage
} from '@/components/layout/account-button';
import { PageLayout } from '@/components/layout/page-layout';
import { followInApp } from '@/lib/navigation';
import { cn } from '@/lib/utils';

// The frame of the pages a signed-in user has (/watches, /lists, and /admin for moderators): once they're signed in,
// the header is the search results' row, with the tabs between those pages in the bar's place and the account menu
// at its end. Each tab is its own page (see frontend.tsx), switched in place without reloading the document.
// Signed out, or while asking, it's the full header and the page's title.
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
        <>
            {/* a 44px bar like the search's card list bar; the open tab is its gold segment. It scrolls sideways
                on phones rather than wrap */}
            <nav
                aria-label='Розділи акаунта'
                className='flex h-11 min-w-0 flex-1 overflow-x-auto rounded-2xl border bg-card shadow-2xl shadow-black/10 dark:shadow-black/30'
            >
                {pagesFor(user).map(({ page: tab, label, icon: Icon }) => (
                    <a
                        key={tab}
                        href={tab}
                        onClick={followInApp}
                        aria-current={tab === page ? 'page' : undefined}
                        className={cn(
                            'flex shrink-0 items-center gap-2 px-4 text-sm font-semibold whitespace-nowrap transition-colors outline-none not-first:border-l focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
                            tab === page
                                ? 'bg-primary/15 text-primary'
                                : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        <Icon className='size-4 max-sm:hidden' />
                        {label}
                    </a>
                ))}
            </nav>
            <AccountButton auth={auth} />
        </>
    );
    return (
        <PageLayout title={title} heading={heading || undefined}>
            {children}
        </PageLayout>
    );
}
