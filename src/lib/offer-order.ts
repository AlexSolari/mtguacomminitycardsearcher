// The order of a card's offers: shops first, players and channels first, or all of them together by price in UAH
// (ADR 0023). Browser-only, pure.
import { sellerUah, type Split } from '@/lib/results';
import type { CardResult } from '@/shared/search-result';

export type OfferOrder = 'shops' | 'players' | 'mixed';

// Saved by an older version, edited by hand or corrupted: anything unrecognised is the default, shops first.
export const parseOrder = (raw: string | null): OfferOrder =>
    raw === 'players' || raw === 'mixed' ? raw : 'shops';

// What an offer is sorted by in the mixed order: a shop's price, a channel post's asking price, or a player's
// TCGplayer price at their own rate, else at the NBU's (`nbuRate`); null when there's none.
export function offerUah(l: CardResult, nbuRate: number | null): number | null {
    if (l.seller?.fromChannel) return l.askingUah ?? null;
    if (l.seller) return sellerUah(l, nbuRate ?? undefined);
    return l.price;
}

// A card's exact matches, players' and channels' offers in one list, by offerUah; those without one last. A tie puts
// the shop first (the sort is stable and the shops' offers come first).
export function mixedOffers(split: Split, nbuRate: number | null) {
    const uah = new Map(
        [...split.exact, ...split.traders, ...split.channels].map((l) => [
            l,
            offerUah(l, nbuRate) ?? Infinity
        ])
    );
    return [...uah.keys()].sort((a, b) => uah.get(a)! - uah.get(b)!);
}

// Whether any of the offers is a player's priced at the NBU's rate: one with a USD price and no rate of their own.
export const usesNbuRate = (links: CardResult[]) =>
    links.some(
        (l) =>
            l.seller &&
            !l.seller.fromChannel &&
            l.usdPrice !== undefined &&
            l.usdRate === undefined
    );
