import {
    FIRST_REQUEST_CARDS,
    type SearchRequest
} from '@/shared/search-request';

// Cards per request: the server's MAX_CARDS_PER_REQUEST. The server paces each shop itself (see ShopLimits in
// search-route.ts), so a list is sent whole: batched shops (MTGin, Nerdik, Mana Vault, CartOn, Magic Swamp) then look
// it all up at once.
const CARDS_PER_REQUEST = 100;

// A list this short is all on screen at once, so it has no top to fill in first: it goes in one request, not urgent,
// one batch per batched shop rather than an early one for its first cards.
export const SMALL_LIST_CARDS = 4;

// A search's requests, in list order, each with the index of its first card in the list. The first
// FIRST_REQUEST_CARDS cards go first, marked urgent, so they reach the name lookup and the batched shops ahead of the
// rest and the top of the list fills in sooner; the rest go CARDS_PER_REQUEST at a time. A small list is one request.
export function searchRequests(
    names: string[]
): { start: number; request: SearchRequest }[] {
    const small = names.length <= SMALL_LIST_CARDS;
    const requests: { start: number; request: SearchRequest }[] = [];
    for (let start = 0; start < names.length;) {
        const first = start === 0 && !small;
        const end = Math.min(
            names.length,
            start + (first ? FIRST_REQUEST_CARDS : CARDS_PER_REQUEST)
        );
        const cards = names.slice(start, end);
        requests.push({
            start,
            request: first ? { cards, urgent: true } : { cards }
        });
        start = end;
    }
    return requests;
}
