import { exactNameQuery } from '@/shared/matching';

// Links to a card on Scryfall, made in the browser: its image and its page come straight from Scryfall, never through
// our server, so they don't count against our share of Scryfall's rate limit.

export type ScryfallImageSize = 'small' | 'normal';

// Redirects to the card's image (a printing Scryfall picks); a name Scryfall doesn't know answers 404.
export const scryfallImage = (card: string, version: ScryfallImageSize) =>
    `https://api.scryfall.com/cards/named?${new URLSearchParams({ exact: card, format: 'image', version })}`;

// A search for exactly that name, which Scryfall opens as the card's page when one card has it
export const scryfallPage = (card: string) =>
    `https://scryfall.com/search?${new URLSearchParams({ q: exactNameQuery(card) })}`;

// Card names starting like `text`, for a moderator picking a card: Scryfall's autocomplete, asked from the browser
// (like the links above, so it doesn't count against our share of Scryfall's rate limit). Nothing for text too short
// to narrow it down, or when Scryfall doesn't answer.
//   {"object":"catalog","total_values":2,"data":["Sol Ring","Sol Ring // …"]}
export const MIN_SUGGEST_LENGTH = 3;
export async function autocompleteCards(
    text: string,
    signal?: AbortSignal,
    fetchFn: typeof fetch = fetch
): Promise<string[]> {
    const q = text.trim();
    if (q.length < MIN_SUGGEST_LENGTH) return [];
    try {
        const res = await fetchFn(
            `https://api.scryfall.com/cards/autocomplete?${new URLSearchParams({ q })}`,
            { signal }
        );
        if (!res.ok) return [];
        const { data } = (await res.json()) as { data?: unknown };
        return Array.isArray(data)
            ? data.filter((name) => typeof name === 'string')
            : [];
    } catch (err) {
        if (signal?.aborted) throw err;
        return [];
    }
}
