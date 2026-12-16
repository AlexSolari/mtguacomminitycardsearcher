// The body of POST /api/search.
export type SearchRequest = {
    cards: string[];
    // a search's first request: batched shops send its cards without waiting for their batch window
    urgent?: boolean;
    // opened from the statistics page (/stats): not counted in them (ADR 0018)
    fromStats?: boolean;
};

// A search's first cards go in a request of their own, sent before the rest, marked `urgent` (unless the list is
// small, see src/lib/search-requests.ts). The server makes at most this many of a request's cards urgent, so a
// client can't mark a whole list so.
export const FIRST_REQUEST_CARDS = 2;

// The most cards one request may hold; the server answers a longer one 400 (ADR 0004). The frontend sends a list in
// requests of up to this many, and a search holds at most this many cards.
export const MAX_CARDS_PER_REQUEST = 100;
