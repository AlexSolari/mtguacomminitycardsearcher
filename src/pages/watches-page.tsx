import { useState } from 'react';
import { CHECK_EVERY_HOURS } from '@/shared/watches';
import { MAX_NEXT_LENGTH } from '@/shared/account';
import { HOURS, plural } from '@/shared/i18n';
import {
    LoginFailureNotice,
    PrivacyNote,
    SignInButton
} from '@/components/account';
import { CardWatches } from '@/components/watches/card-watches';
import { watchUrl } from '@/components/search/watch-link';
import { AccountLayout } from '@/components/layout/account-layout';
import { Loading, Notice } from '@/components/layout/page-layout';
import { SERVER_ERROR } from '@/lib/api-error';
import { useAccount } from '@/hooks/use-account';
import { useLoginFailure } from '@/hooks/use-login-failure';

// The cards a search sent here (?add=, once per card), each once.
const cardsToAdd = () => [
    ...new Set(
        new URLSearchParams(location.search)
            .getAll('add')
            .map((c) => c.trim())
            .filter(Boolean)
    )
];

// Where sign-in returns: this page with as many of the cards as fit in the `next` sign-in takes.
function returnTo(cards: string[]) {
    for (let n = cards.length; n > 0; n--) {
        const url = watchUrl(cards.slice(0, n));
        if (url.length <= MAX_NEXT_LENGTH) return url;
    }
    return '/watches';
}

// /watches, "Стежити за картами": a signed-in user lists cards to be told about in Telegram when they turn up in stock.
// A search links here with ?add=<card>: one fills the form, several are offered to add at once. They survive the
// sign-in (they're in `next`).
export function WatchesPage() {
    const auth = useAccount();
    const loginFailure = useLoginFailure();
    const [cards] = useState(cardsToAdd);
    const card = cards.length === 1 ? cards[0]! : null;
    const next = returnTo(cards);

    return (
        <AccountLayout page='/watches' title='Стежити за картами' auth={auth}>
            {loginFailure && <LoginFailureNotice reason={loginFailure} />}
            {auth === undefined ? (
                <Loading />
            ) : auth === null ? (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            ) : auth.user ? (
                <CardWatches initialCards={cards} />
            ) : (
                <section className='grid gap-4'>
                    <p className='leading-relaxed'>
                        {card ? (
                            <>
                                Немає <b>{card}</b> у наявності?{' '}
                            </>
                        ) : cards.length > 1 ? (
                            'Немає цих карт у наявності? '
                        ) : (
                            'Немає потрібної карти в наявності? '
                        )}
                        Увійдіть через Telegram і{' '}
                        {cards.length > 1 ? 'додайте їх' : 'додайте її'}: ми
                        напишемо вам, щойно{' '}
                        {cards.length > 1
                            ? 'котрась з’явиться'
                            : 'вона з’явиться'}{' '}
                        в будь-якому з магазинів. Перевіряємо кожні{' '}
                        {plural(CHECK_EVERY_HOURS, HOURS)}.
                    </p>
                    <SignInButton enabled={auth.loginEnabled} next={next} />
                    <PrivacyNote />
                </section>
            )}
        </AccountLayout>
    );
}
