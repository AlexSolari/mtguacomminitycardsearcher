// Searching again only the cards whose search failed, at a shop or as a whole (ADR 0012). The server still has the
// answers of the shops that didn't fail, so only the failed ones are asked again. A card keeps the offers it has until
// their shop answers anew: a retry that fails too takes nothing away. Browser-only, pure.
import type { SearchResult } from '@/shared/search-result';
import { SHOP_IDS } from '@/shared/shops';

export const hasFailed = (r: SearchResult | null): r is SearchResult =>
    !!r && !r.pending?.length && r.errors.length > 0;

// What a card shows from the retry's start to its first answer: the failed shops as still searching. An error with no
// shop doesn't say which had answered, so then it's all of them, or a card with nothing yet, when it had no offers.
export function startRetry(earlier: SearchResult): SearchResult | null {
    const shops = earlier.errors.flatMap((e) => (e.shop ? [e.shop] : []));
    const whole = shops.length < earlier.errors.length;
    if (whole && earlier.links.length === 0) return null;
    return { ...earlier, errors: [], pending: whole ? SHOP_IDS : shops };
}

// A retry's answer so far, with the earlier offers of the shops it says nothing of: still searching, or failed.
export function withEarlier(
    update: SearchResult,
    earlier: SearchResult | null
): SearchResult {
    const unsure = new Set([
        ...(update.pending ?? []),
        ...update.errors.map((e) => e.shop)
    ]);
    const kept = earlier?.links.filter((l) => unsure.has(l.shop)) ?? [];
    return kept.length > 0
        ? { ...update, links: [...update.links, ...kept] }
        : update;
}

// A card whose request ended before it was complete, with why. What had come in stays (`last`), and in a retry so does
// what the card had before it: its offers, and the failures of the shops that hadn't answered yet.
export function cutShort(
    card: string,
    last: SearchResult | null,
    earlier: SearchResult | null,
    message: string
): SearchResult {
    const had = last ?? earlier;
    const stillFailed =
        earlier?.errors.filter(
            (e) => e.shop && (!last || last.pending?.includes(e.shop))
        ) ?? [];
    return {
        card: had?.card ?? card,
        fullName: had?.fullName,
        typed: had?.typed,
        links: had?.links ?? [],
        errors: [...(last?.errors ?? []), ...stillFailed, { message }]
    };
}
