import { useEffect, useRef } from 'react';
import type { CardEntry } from '@/lib/decklist';
import { searchQuery } from '@/lib/search-url';

// Keeps the search on screen in the address bar, so copying or reloading it gives that search. Returns what to call
// with the cards of each search started. The hash (#plan) stays.
//
// The page has two history entries once the order plan was opened (usePlanView), and a search writes only the current
// one. Moving between them doesn't search again, so the entry arrived at is written too: it may hold an earlier search.
export function useSearchAddress() {
    const query = useRef<string | null>(null); // null: nothing searched yet
    const write = () => {
        if (query.current !== null)
            history.replaceState(
                history.state,
                '',
                query.current + location.hash
            );
    };
    useEffect(() => {
        addEventListener('popstate', write);
        return () => removeEventListener('popstate', write);
    }, []);
    return (cards: CardEntry[]) => {
        query.current = searchQuery(cards);
        write();
    };
}
