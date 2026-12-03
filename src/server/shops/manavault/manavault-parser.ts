import type { CardResult } from '@/shared/search-result';
import {
    languageCode,
    toPrice,
    withEdition
} from '@/server/shops/parse-helpers';

// One answer of manavaultstore.com's POST /api/v1/prices with `offers: true` (`{"answers":[…]}`, one per name, the
// same as what GET /api/v1/prices?q=…&offers=true returns) — JSON, one row per seller's offer, in stock only,
// already close to CardResult. A printing's offers share its card page as `url`, and no row names its seller:
//   {"query":"sol ring","match":"exact","updatedAt":"2026-11-09T10:44:27.090Z",
//    "results":[{"shop":"manavault","name":"Sol Ring","set":"NCC","setName":"New Capenna Commander","number":"379",
//      "url":"https://manavaultstore.com/cards/<scryfall id>?utm_source=price_api&utm_medium=price_api",
//      "image":"https://cards.scryfall.io/normal/front/…jpg","price":76,"fromPrice":false,"stock":1,"foil":false,
//      "language":"EN","condition":"NM","artSeries":false}, …]}
// `match` is "exact" when a card has exactly the queried name (then only it comes back), else "partial": every
// name containing the query's words, "none" when nothing matches. A name the API rejects gets `error` instead.
// `etched`, `altered` and `signed` appear only when true.
// `fromPrice` marks a row that merges offers at different prices (`price` the cheapest, `stock` their sum); it's
// always false with `offers: true`, but is passed through should a merged row come back.
type ManavaultRow = {
    name: string;
    setName?: string | null;
    number?: string | null;
    url: string;
    image?: string | null;
    price?: number | null; // UAH
    fromPrice?: boolean;
    stock?: number | null;
    foil?: boolean;
    language?: string | null;
    condition?: string | null; // MT, NM, EX, GD, LP, PL, PO
    artSeries?: boolean;
    etched?: boolean;
    altered?: boolean;
    signed?: boolean;
};

export type ManavaultAnswer = {
    query?: string; // the name as sent; answers are paired with names by it (ADR 0002)
    match?: 'exact' | 'partial' | 'none';
    results?: ManavaultRow[];
    error?: string;
};

// Offers alike in everything but stock (two sellers' copies of a printing at one price) are one result with their
// stock added up, as CartOn's: the total is the same, and no two results share a URL, price and details (ADR 0010).
export function parseManavault(json: ManavaultAnswer): CardResult[] {
    const results = new Map<string, CardResult>();
    for (const offer of offers(json)) {
        const key = JSON.stringify({ ...offer, stock: 0 });
        const alike = results.get(key);
        if (alike) alike.stock! += offer.stock!;
        else results.set(key, offer);
    }
    return [...results.values()];
}

function offers(json: ManavaultAnswer): CardResult[] {
    return (json.results ?? []).flatMap((row) => {
        // a malformed row is skipped, not thrown on: it would take the card's other offers with it
        if (!row?.name || !row.url || !(Number(row.stock) > 0)) return [];
        return [
            {
                shop: 'manavault' as const,
                // "Sol Ring — New Capenna Commander #379, Etched"
                name: withEdition(
                    row.name,
                    row.setName,
                    row.number,
                    row.etched && 'Etched',
                    row.altered && 'Altered',
                    row.signed && 'Signed'
                ),
                url: row.url,
                image: row.image || null,
                price: toPrice(row.price),
                fromPrice: row.fromPrice || undefined,
                stock: Number(row.stock),
                foil: !!(row.foil || row.etched),
                language: languageCode(row.language),
                condition: row.condition || undefined,
                artSeries: row.artSeries
            }
        ];
    });
}
