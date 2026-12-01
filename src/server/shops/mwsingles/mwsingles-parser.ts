import type { CardResult } from '@/shared/search-result';
import {
    abs,
    capitalize,
    isArtSeriesSet,
    languageCode,
    toPrice,
    withEdition
} from '@/server/shops/parse-helpers';

// mwsingles.com/api/partner/v1/inventory: the shop's whole MTG stock as one snapshot, an offer per stock item
// (printing × language × finish × condition), fetched hourly by MwsinglesInventory:
//   {"schema_version":1,"generated_at":"2026-12-01T12:00:00Z","currency":"UAH","offer_count":4572,
//    "offers":[{"stock_id":"0004e9d5-…","card_id":"84135fbf-…","printing_id":"4efd2181-…","game":"mtg",
//      "name":"ED-E, Lonesome Eyebot","is_token":false,"set_code":"PIP","set_name":"Fallout",
//      "collector_number":"432","language":"en","finish":"nonfoil","condition":"NM",
//      "treatment":"extendedart, legendary","rarity":"rare","available_quantity":1,"price_minor":2500,
//      "currency":"UAH","image_url":"https://mwsingles.com/api/media/….webp","image_language":"en",
//      "product_url":"https://mwsingles.com/cards/84135fbf-…?printing=4efd2181-…&finish=nonfoil"}]}
// A double-faced card is listed under its full name ("Ondu Inversion // Ondu Skyruins"). Only the fields read here
// are typed; `image_language` is the scan's, not the card's, so it's never read.
export type MwsinglesOffer = {
    stock_id?: string;
    card_id?: string;
    printing_id?: string;
    game?: string;
    name?: string;
    is_token?: boolean;
    set_name?: string | null;
    collector_number?: string | null;
    language?: string | null;
    finish?: string | null; // "nonfoil", "foil", "etched"…
    condition?: string | null; // "NM", "LP"…
    available_quantity?: number; // in stock, less copies held for orders
    price_minor?: number | null; // kopiyky
    currency?: string;
    image_url?: string | null;
    product_url?: string | null;
};

export type MwsinglesSnapshot = {
    schema_version?: unknown;
    offer_count?: unknown;
    offers?: unknown;
};

// The offers of a whole, current-schema snapshot. Anything else throws, so the caller keeps the inventory it has:
// a snapshot is all of the shop's stock, and replacing it with part of one would hide the rest.
export function snapshotOffers(json: MwsinglesSnapshot): MwsinglesOffer[] {
    if (json?.schema_version !== 1)
        throw new Error(
            `unsupported inventory schema ${String(json?.schema_version)}`
        );
    const { offers, offer_count } = json;
    if (!Array.isArray(offers)) throw new Error('inventory without offers');
    if (typeof offer_count === 'number' && offer_count !== offers.length)
        throw new Error(
            `inventory has ${offers.length} offers of ${offer_count}`
        );
    return offers;
}

// Offers a search may show: MTG cards (no tokens), with a name.
export const isCardOffer = (o: MwsinglesOffer) =>
    !!o?.name && (o.game ?? 'mtg') === 'mtg' && !o.is_token;

// One result per in-stock offer; each `stock_id` stays its own result, even when another has the same printing.
export function parseMwsingles(
    offers: MwsinglesOffer[],
    base: string
): CardResult[] {
    return (offers ?? []).flatMap((o) => {
        if (!isCardOffer(o) || !((o.available_quantity ?? 0) > 0)) return [];
        const finish = o.finish || 'nonfoil';
        const url = productUrl(o, finish, base);
        if (!url) return [];
        const kopiyky =
            (o.currency ?? 'UAH') === 'UAH' ? toPrice(o.price_minor) : null;
        return [
            {
                shop: 'mwsingles' as const,
                // "Sol Ring — Commander Masters #395, Etched". The shop's `treatment` is left out: it mixes frame
                // effects every such card has ("legendary", "enchantment", "inverted") with raw tags
                // ("extendedart"), and the set and number already tell the printing apart.
                name: withEdition(
                    o.name!,
                    o.set_name,
                    o.collector_number,
                    ['nonfoil', 'foil'].includes(finish)
                        ? null
                        : capitalize(finish)
                ),
                url,
                image: abs(base, o.image_url ?? undefined),
                price: kopiyky === null ? null : kopiyky / 100,
                artSeries: isArtSeriesSet(o.set_name),
                stock: o.available_quantity,
                foil: finish !== 'nonfoil',
                language: languageCode(o.language),
                condition: o.condition || undefined
            }
        ];
    });
}

// The offer's own link, as the shop asks; one that's missing or leaves the shop is built from the ids instead.
function productUrl(o: MwsinglesOffer, finish: string, base: string) {
    const given = abs(base, o.product_url ?? undefined);
    if (given && new URL(given).host === new URL(base).host) return given;
    if (!o.card_id) return null;
    const query = new URLSearchParams({
        ...(o.printing_id && { printing: o.printing_id }),
        finish
    });
    return abs(base, `/cards/${encodeURIComponent(o.card_id)}?${query}`);
}
