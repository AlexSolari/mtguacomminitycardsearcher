// How a card's offers are grouped and priced, for the result sections and the summary. Browser-only, pure.
import { MAX_COUNT } from '@/lib/decklist';
import { isArtSeries, isExactMatch, normalize } from '@/shared/matching';
import type {
    CardResult,
    OfferGroup,
    SearchResult
} from '@/shared/search-result';
import type { ShopId } from '@/shared/shops';

// React key for an offer: the URL alone isn't unique (ADR 0010).
export const offerKey = (l: CardResult) =>
    `${l.url}|${l.price}|${l.foil}|${l.language}|${l.condition}` +
    (l.seller ? `|${l.seller.list}|${l.name}|${l.seller.printing}` : '');

// The group an offer reports in click stats: a channel's offer sits in the traders' section but stays 'channels', and
// in the mixed order players' and channels' offers sit among the exact matches but stay their own.
export const offerGroup = (l: CardResult, section: OfferGroup): OfferGroup =>
    l.seller?.fromChannel
        ? 'channels'
        : l.shop === 'traders'
          ? 'traders'
          : section;

// A trader's price in UAH: Scryfall's USD price at their rate, else at `fallbackRate` (the NBU's, in the mixed
// order), to the hryvnia; null without a price or a rate.
export function sellerUah(l: CardResult, fallbackRate?: number): number | null {
    const rate = l.usdRate ?? fallbackRate;
    return l.usdPrice !== undefined && rate !== undefined
        ? Math.round(l.usdPrice * rate)
        : null;
}

// How much cheaper than its old price an offer is, in whole percent; null without a discount.
export const discountOf = (link: CardResult) =>
    link.oldPrice && link.price !== null
        ? Math.round((1 - link.price / link.oldPrice) * 100) || null
        : null;

const byPrice = (a: CardResult, b: CardResult) =>
    (a.price ?? Infinity) - (b.price ?? Infinity);
const byUsdPrice = (a: CardResult, b: CardResult) =>
    (a.usdPrice ?? Infinity) - (b.usdPrice ?? Infinity);
const byAskingPrice = (a: CardResult, b: CardResult) =>
    (a.askingUah ?? Infinity) - (b.askingUah ?? Infinity);
const minPrice = (links: CardResult[]) =>
    links.reduce<number | null>(
        (min, l) =>
            l.price !== null && (min === null || l.price < min) ? l.price : min,
        null
    );

// Groups, each sorted by price: exact matches → auctions → traders → channels → other (fuzzy) matches → Art Series.
// A card's "best price" / "from" use the first non-empty of exact → other → art (ADR 0010).
// Computed once per result object (results never change) and shared by CardSection and SearchSummary.
export type Split = {
    exact: CardResult[];
    auctions: CardResult[];
    traders: CardResult[]; // by USD price
    channels: CardResult[]; // sale channels' offers (ADR 0020), by the price they ask
    art: CardResult[];
    other: CardResult[];
    pricing: Set<CardResult>;
    min: number | null;
    // The "best price" badge: the cheapest of `pricing`, only when it has two priced offers or more (ADR 0010).
    best: Set<CardResult>;
};
const splits = new WeakMap<SearchResult, Split>();
export function splitMatches(r: SearchResult): Split {
    let split = splits.get(r);
    if (split) return split;

    const exact: CardResult[] = [];
    const auctions: CardResult[] = [];
    const traders: CardResult[] = [];
    const channels: CardResult[] = [];
    const art: CardResult[] = [];
    const other: CardResult[] = [];
    for (const l of r.links) {
        if (l.seller?.fromChannel) channels.push(l);
        else if (l.shop === 'traders') traders.push(l);
        else if (l.auction) auctions.push(l);
        else if (isArtSeries(l)) art.push(l);
        else if (isExactMatch(l.name, r.card, r.fullName)) exact.push(l);
        else other.push(l);
    }
    for (const group of [exact, auctions, art, other]) group.sort(byPrice);
    traders.sort(byUsdPrice);
    channels.sort(byAskingPrice);
    const pricing = exact.length > 0 ? exact : other.length > 0 ? other : art;
    const min = minPrice(pricing);
    const priced = pricing.filter((l) => l.price !== null);

    split = {
        exact,
        auctions,
        traders,
        channels,
        art,
        other,
        pricing: new Set(pricing),
        min,
        best: new Set(
            priced.length > 1 ? priced.filter((l) => l.price === min) : []
        )
    };
    splits.set(r, split);
    return split;
}

// The cheapest way to buy `count` copies from `offers` (sorted by price): fill from the cheapest offer up, each
// up to its stock. Offers without a stock figure count as plenty; offers without a price are skipped.
// "від" prices count as-is, so the cost is a lower bound. `copies < count` = the shops don't have enough.
export function cheapestCopies(offers: CardResult[], count: number) {
    const { cost, copies } = allocateCopies(offers, count);
    return { cost, copies };
}

// A list's entries with those for the same card merged, their counts added up to MAX_COUNT (ADR 0011). Keyed by the card its
// search found, else the name as typed; the first entry's fields and result win, unless its result is still pending
// and a later one's isn't. Entries keep their order, at their first line.
export function mergeSameCard<
    T extends { card: string; count: number; result: SearchResult | null }
>(entries: T[]): T[] {
    const merged = new Map<string, T>();
    for (const e of entries) {
        const key = normalize(e.result?.card ?? e.card);
        const seen = merged.get(key);
        if (!seen) {
            merged.set(key, e);
            continue;
        }
        const pending = (r: SearchResult | null) => !!r?.pending?.length;
        merged.set(key, {
            ...seen,
            count: Math.min(seen.count + e.count, MAX_COUNT),
            result:
                pending(seen.result) && !pending(e.result)
                    ? e.result
                    : seen.result
        });
    }
    return [...merged.values()];
}

export const isComplete = (entry: { result: SearchResult | null }) =>
    entry.result !== null && !entry.result.pending?.length;

// What a list's search couldn't check, so "not found" there isn't "not in stock": per shop, the cards whose search
// failed there; and per reason, those whose search failed as a whole (an error with no shop).
export function searchFailures(
    entries: { card: string; count: number; result: SearchResult | null }[]
) {
    const shops = new Map<ShopId, number>();
    const reasons = new Map<string, number>();
    const add = <K>(counts: Map<K, number>, key: K) =>
        counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const { result } of mergeSameCard(entries))
        for (const e of result?.errors ?? [])
            if (e.shop) add(shops, e.shop);
            else add(reasons, e.message);
    return { shops, reasons };
}

// The summary over a list's search, for the cards searched so far, counting what's in for cards still waiting on a
// shop (they don't count as finished, missing or short until they're complete). A card on two lines of the list is
// one card, wanted as many times as both say (mergeSameCard).
export type Summary = {
    cards: number;
    finished: number;
    found: number; // with an exact match
    offers: number;
    // The cheapest way to buy the list: exact matches only, as many copies as it asks for, within shop stock. Fuzzy
    // matches, Art Series and auctions aren't the card or have no fixed price; traders' offers are guides.
    total: number;
    missing: string[]; // no exact match, and every shop answered
    short: { card: string; copies: number; count: number }[];
    failedShops: Map<ShopId, number>; // shop → cards whose search failed there
};
export function summarize(
    entries: { card: string; count: number; result: SearchResult | null }[]
): Summary {
    const cards = mergeSameCard(entries);
    const summary: Summary = {
        cards: cards.length,
        finished: 0,
        found: 0,
        offers: 0,
        total: 0,
        missing: [],
        short: [],
        failedShops: searchFailures(cards).shops
    };
    for (const entry of cards) {
        const { card, count, result } = entry;
        if (!result) continue;
        const complete = isComplete(entry);
        if (complete) summary.finished++;
        summary.offers += result.links.length;

        const { exact } = splitMatches(result);
        if (exact.length === 0) {
            if (complete && result.errors.length === 0)
                summary.missing.push(card);
            continue;
        }
        summary.found++;
        const { cost, copies } = cheapestCopies(exact, count);
        summary.total += cost;
        if (complete && copies < count)
            summary.short.push({ card, copies, count });
    }
    return summary;
}

// cheapestCopies, with which offers it took and how many of each (for the order plan).
export function allocateCopies(offers: CardResult[], count: number) {
    let cost = 0;
    let copies = 0;
    const picks: { offer: CardResult; qty: number }[] = [];
    for (const o of offers) {
        if (copies >= count) break;
        if (o.price === null) continue;
        const take = Math.min(count - copies, o.stock ?? Infinity);
        cost += take * o.price;
        copies += take;
        picks.push({ offer: o, qty: take });
    }
    return { cost, copies, picks };
}

// Nothing to show for the card: no offers, no shop failed (a failure shows a "check manually" tile), and no shop
// still searching.
export const isNotFound = (r: SearchResult) =>
    r.links.length === 0 && r.errors.length === 0 && !r.pending?.length;
