import {
    isArtSeriesSet,
    languageCode,
    mergeAlike,
    toPrice,
    toStock
} from '@/server/shops/parse-helpers';
import type { CardResult } from '@/shared/search-result';

export type CartonOffer = {
    amount?: number;
    price?: number;
    attributes?: { key?: string; value?: string }[];
};

export type CartonProduct = {
    name?: string;
    url?: string;
    imageUrl?: string | null;
    expansion?: { name?: string; slug?: string };
    offers?: { nodes?: (CartonOffer | null)[] };
};

// CartOn's offer attributes carry Ukrainian labels. Conditions, as the product pages name them:
// mint, near-mint, excellent, good, played. Labels for lightly or heavily played haven't been seen yet; an unknown
// label just gets no badge.
const CONDITIONS: Record<string, string> = {
    Ідеальний: 'M',
    'Майже ідеальний': 'NM',
    Відмінний: 'EX',
    Добрий: 'GD',
    'Був у грі': 'PL'
};

const FINISHES: Record<string, boolean> = { Foil: true, 'Non-foil': false };

// CartOn's GraphQL API (POST /graphql), `products(search: …) { nodes { … } }`: one product per printing in stock,
// with its offers:
//   {"name":"Sol Ring (SOC-427)","url":"https://carton.cards/magic-the-gathering/singles/…/sol-ring-soc-427-en-v1",
//    "imageUrl":"https://storage.carton.cards/…","expansion":{"name":"Secrets of Strixhaven Commander (SOC)",…},
//    "offers":{"nodes":[{"amount":1,"price":666,"attributes":[{"key":"language","value":"Англійська"},
//      {"key":"condition","value":"Ідеальний"},{"key":"version","value":"Foil"}]}]}}
// Offers alike in finish, language, condition and price become one result with their stock added up (ADR 0010).
export function parseCarton(products: unknown): CardResult[] {
    if (!Array.isArray(products)) return [];
    const results = products.flatMap((p: CartonProduct | null) => {
        const { name, url, imageUrl, expansion, offers } = p ?? {};
        if (!name || !url) return [];
        return (offers?.nodes ?? []).flatMap((o) => {
            const stock = toStock(o?.amount);
            if (stock === null) return [];
            const attr = (key: string) =>
                o!.attributes?.find((a) => a?.key === key)?.value ?? '';
            return [
                {
                    shop: 'carton' as const,
                    name,
                    url,
                    image: imageUrl || null,
                    price: toPrice(o!.price),
                    artSeries: isArtSeriesSet(expansion?.name),
                    stock,
                    foil: FINISHES[attr('version')],
                    // "Інша" (other) has no code
                    language: languageCode(attr('language')),
                    condition: CONDITIONS[attr('condition')]
                }
            ];
        });
    });
    return mergeAlike(results);
}
