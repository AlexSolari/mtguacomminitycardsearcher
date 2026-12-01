import type { CardResult } from '@/shared/search-result';
import {
    abs,
    capitalize,
    isArtSeriesSet,
    languageCode,
    toPrice,
    withEdition
} from '@/server/shops/parse-helpers';

// mwsingles.com/api/list/review (POST {"game":"mtg","text":"1 Sol Ring\n1 Opt"}): the shop's own decklist check.
// One line per line of the text, each with the cards it matched and their in-stock variants:
//   {"lines":[{"line_number":1,"input":"1 Sol Ring","name":"Sol Ring","status":"available",
//     "candidates":[{"id":"9ca4f353-…","name":"Sol Ring","image_url":"https://cards.scryfall.io/…",
//       "variants":[{"card_id":"9ca4f353-…","printing_id":"cf7d7d23-…","name":"Sol Ring",
//         "set_name":"Love Your LGS 2022","collector_number":"1","language":"en","finish":"foil",
//         "condition":"NM","image_url":"https://cards.scryfall.io/…",
//         "price_minor":35500,"available":1}]}]}]}
// A double-faced card is one candidate under its full name ("Egon, God of Death // Throne of Death"), whichever
// face the line names. Only the fields read here are typed.
export type MwsinglesVariant = {
    card_id: string;
    printing_id: string;
    name?: string | null;
    set_name?: string | null;
    collector_number?: string | null;
    language?: string | null;
    finish?: string | null; // "nonfoil", "foil", "etched"
    condition?: string | null; // "NM", "LP"…
    image_url?: string | null;
    price_minor?: number | null; // kopiyky
    available?: number; // in stock, less copies held in carts
};

export type MwsinglesCard = {
    name: string;
    image_url?: string | null;
    variants?: MwsinglesVariant[];
};

export type MwsinglesLine = {
    line_number?: number;
    name?: string; // the line's card name, without its count
    candidates?: MwsinglesCard[];
};

export type MwsinglesReview = { lines?: MwsinglesLine[] };

// One result per in-stock variant (printing × language × finish × condition), linked to its printing and finish.
export function parseMwsingles(
    line: MwsinglesLine,
    base: string
): CardResult[] {
    return (line?.candidates ?? [])
        .filter((c) => c?.name)
        .flatMap((c) =>
            (c.variants ?? [])
                .filter(
                    (v) => v?.card_id && v.printing_id && (v.available ?? 0) > 0
                )
                .map((v) => {
                    const finish = v.finish ?? 'nonfoil';
                    const kopiyky = toPrice(v.price_minor);
                    const query = new URLSearchParams({
                        printing: v.printing_id,
                        finish
                    });
                    return {
                        shop: 'mwsingles' as const,
                        // "Sol Ring — Commander Masters #395, Etched". The shop's `treatment` is left out: it mixes
                        // frame effects every such card has ("legendary", "enchantment", "inverted") with raw tags
                        // ("extendedart"), and the set and number already tell the printing apart.
                        name: withEdition(
                            v.name || c.name,
                            v.set_name,
                            v.collector_number,
                            ['nonfoil', 'foil'].includes(finish)
                                ? null
                                : capitalize(finish)
                        ),
                        url: abs(
                            base,
                            `/cards/${encodeURIComponent(v.card_id)}?${query}`
                        )!,
                        image: abs(
                            base,
                            v.image_url ?? c.image_url ?? undefined
                        ),
                        price: kopiyky === null ? null : kopiyky / 100,
                        artSeries: isArtSeriesSet(v.set_name),
                        stock: v.available,
                        foil: finish !== 'nonfoil',
                        language: languageCode(v.language),
                        condition: v.condition || undefined
                    };
                })
        );
}
