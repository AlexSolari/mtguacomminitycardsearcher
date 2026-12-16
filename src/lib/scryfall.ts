// Links to a card on Scryfall, made in the browser: its image and its page come straight from Scryfall, never through
// our server, so they don't count against our share of Scryfall's rate limit.

export type ScryfallImageSize = 'small' | 'normal';

// Redirects to the card's image (a printing Scryfall picks); a name Scryfall doesn't know answers 404.
export const scryfallImage = (card: string, version: ScryfallImageSize) =>
    `https://api.scryfall.com/cards/named?${new URLSearchParams({ exact: card, format: 'image', version })}`;

// A search for exactly that name, which Scryfall opens as the card's page when one card has it
export const scryfallPage = (card: string) =>
    `https://scryfall.com/search?${new URLSearchParams({ q: `!"${card}"` })}`;
