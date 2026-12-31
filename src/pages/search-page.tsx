import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { CardListForm } from '@/components/search/card-list-form';
import { CollapsedCardList } from '@/components/search/collapsed-card-list';
import { useMutagenicGrowthEasterEgg } from '@/components/search/mutagenic-growth-easter-egg';
import { ResultsPanel } from '@/components/search/results-panel';
import { SupportLine } from '@/components/search/support-line';
import { LandingInvites } from '@/components/search/landing-invites';
import { SiteFooter } from '@/components/layout/site-footer';
import { SiteHeader, SiteLogo } from '@/components/layout/site-header';
import { SignedInAccountButton } from '@/components/layout/account-button';
import { useResultsView } from '@/components/search/view-toggle';
import { useCardSearch } from '@/hooks/use-card-search';
import { usePreventFileDropNavigation } from '@/hooks/use-file-drop';
import { useLoginFailure } from '@/hooks/use-login-failure';
import { useSearchAddress } from '@/hooks/use-search-address';
import { LoginFailureNotice } from '@/components/account';
import { cardListFromQuery, openedFromStats } from '@/lib/search-url';
import { parseCardList, type CardEntry } from '@/lib/decklist';

export function SearchPage() {
    // a shared link (?q=…) opens with its card list filled in, and searches it straight away (below)
    const [text, setText] = useState(() => cardListFromQuery(location.search));
    const { cards, links } = parseCardList(text);
    const cardNames = cards.map((c) => c.name);
    const { entries, submitting, search, retry } = useCardSearch();
    const writeAddress = useSearchAddress();
    const [view, setView] = useResultsView();
    usePreventFileDropNavigation();
    // a sign-in from the results that failed comes back here with its cards and `?login=<reason>`
    const loginFailure = useLoginFailure();
    const easterEgg = useMutagenicGrowthEasterEgg(cardNames);

    // After a search the card list folds into a one-line bar, so results get the full width.
    const [listCollapsed, setListCollapsed] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const expandList = () => {
        setListCollapsed(false);
        requestAnimationFrame(() => textareaRef.current?.focus());
    };
    // The focused field or button goes away with the form, so the focus moves to what took its place. Not for a shared
    // link's search: nobody was in the form yet.
    const listBarRef = useRef<HTMLButtonElement>(null);
    const focusListBar = () =>
        requestAnimationFrame(() =>
            listBarRef.current?.focus({ preventScroll: true })
        );

    // The landing page is just the card list, so it's ready for typing or pasting straight away.
    useEffect(() => textareaRef.current?.focus(), []);

    // Starting a search scrolls back to the top of the results (the full header gives way to the logo then).
    const mainRef = useRef<HTMLElement>(null);
    const startSearch = (toSearch: CardEntry[] = cards, fromStats = false) => {
        if (!search(toSearch, fromStats)) return false;
        writeAddress(toSearch);
        setListCollapsed(true);
        easterEgg.play(toSearch.map((c) => c.name));
        requestAnimationFrame(() =>
            mainRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'start'
            })
        );
        return true;
    };

    // Deferred a tick and cancelled on cleanup, so StrictMode's remount doesn't abort it (ADR 0012).
    useEffect(() => {
        if (cards.length === 0) return;
        const timer = setTimeout(() =>
            startSearch(cards, openedFromStats(location.search))
        );
        return () => clearTimeout(timer);
    }, []);

    // every shop has answered, and some of them had something
    const foundOffers =
        !submitting && !!entries?.some((e) => e.result?.links.length);

    // landing:   no search yet — just the card list, centered
    // collapsed: results at full width, the list folded into a bar above them
    // sidebar:   the list reopened for editing — a sticky column beside the results
    const layout = !entries
        ? 'landing'
        : listCollapsed
          ? 'collapsed'
          : 'sidebar';

    return (
        <div className='mx-auto flex min-h-dvh max-w-7xl flex-col gap-4 px-4 pt-6 pb-10 sm:gap-6 sm:px-6 sm:pt-10 lg:py-8'>
            {/* with results on screen the full header gives way to the logo, beside the card list (below) */}
            {layout === 'landing' && <SiteHeader />}
            {loginFailure && (
                <div
                    className={cn(
                        'w-full',
                        layout === 'landing' && 'mx-auto max-w-2xl'
                    )}
                >
                    <LoginFailureNotice reason={loginFailure} />
                </div>
            )}

            {/* grid-cols-1 = minmax(0, 1fr): without it the single column grows to fit its widest content
                (e.g. the collapsed bar's long line of card names) and the whole page overflows */}
            <main
                ref={mainRef}
                className={cn(
                    'grid scroll-mt-4 grid-cols-1 items-start gap-x-8 gap-y-4',
                    entries && 'content-start',
                    layout === 'landing' && 'justify-items-center',
                    layout === 'sidebar' && 'lg:grid-cols-[340px_minmax(0,1fr)]'
                )}
            >
                <aside
                    className={cn(
                        'min-w-0',
                        // landing: a plain block, so the form takes the full max-w-2xl (a flex row shrank it)
                        layout === 'landing' && 'w-full max-w-2xl',
                        layout === 'collapsed' && 'flex items-center gap-3',
                        layout === 'sidebar' &&
                            'flex flex-col gap-3 lg:sticky lg:top-8'
                    )}
                >
                    {/* sidebar: the logo and the account button in a row of their own, above the form */}
                    {layout === 'sidebar' && (
                        <div className='flex items-center justify-between gap-3'>
                            <SiteLogo />
                            <SignedInAccountButton />
                        </div>
                    )}
                    {listCollapsed ? (
                        <>
                            <SiteLogo />
                            <CollapsedCardList
                                ref={listBarRef}
                                cardNames={cardNames}
                                onExpand={expandList}
                            />
                            <SignedInAccountButton />
                        </>
                    ) : (
                        <CardListForm
                            text={text}
                            onTextChange={setText}
                            cardNames={cardNames}
                            links={links}
                            submitting={submitting}
                            onSearch={() => {
                                if (startSearch()) focusListBar();
                            }}
                            onCollapse={
                                entries
                                    ? () => {
                                          setListCollapsed(true);
                                          focusListBar();
                                      }
                                    : undefined
                            }
                            textareaRef={textareaRef}
                        />
                    )}
                </aside>

                {layout === 'landing' && <LandingInvites />}

                {entries && (
                    <div className='flex min-w-0 flex-col gap-6'>
                        <ResultsPanel
                            entries={entries}
                            view={view}
                            onViewChange={setView}
                            onRetry={retry}
                        />
                        {foundOffers && <SupportLine />}
                    </div>
                )}
            </main>

            <SiteFooter />
            {easterEgg.show}
        </div>
    );
}
