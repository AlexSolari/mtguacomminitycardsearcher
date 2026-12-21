// The order planner: which shop to buy each card from, for the shops the user would order from. Browser-only, pure.
// No delivery cost yet, so planOptions shows the best plan for each number of shops instead (ADR 0011).
import { allocateCopies, mergeSameCard, splitMatches } from '@/lib/results';
import type { CardResult, SearchResult } from '@/shared/search-result';
import type { ShopId } from '@/shared/shops';

// A card of the list, with what can be bought: its exact matches with a price, cheapest first, as in the summary's
// total (auctions and traders' offers never count).
export type PlanCard = { card: string; count: number; offers: CardResult[] };

export function planCards(
    entries: { count: number; result: SearchResult | null; card: string }[]
): PlanCard[] {
    return mergeSameCard(entries).map((e) => ({
        card: e.result?.card ?? e.card,
        count: e.count,
        offers: e.result
            ? splitMatches(e.result).exact.filter((o) => o.price !== null)
            : []
    }));
}

export type PlanLine = { card: string; offer: CardResult; qty: number };
export type ShopOrder = {
    shop: ShopId;
    lines: PlanLine[];
    copies: number;
    subtotal: number;
    fromPrice: boolean; // a line's price is a "від" price, so the subtotal is a lower bound
};
export type Plan = {
    shops: ShopOrder[]; // biggest subtotal first
    total: number;
    copies: number;
    wanted: number;
    short: { card: string; copies: number; count: number }[];
};

// The cheapest way to buy the list from `allowed`.
export function planOrder(
    cards: PlanCard[],
    allowed: ReadonlySet<ShopId>
): Plan {
    const orders = new Map<ShopId, ShopOrder>();
    const plan: Plan = { shops: [], total: 0, copies: 0, wanted: 0, short: [] };
    for (const { card, count, offers } of cards) {
        const { cost, copies, picks } = allocateCopies(
            offers.filter((o) => allowed.has(o.shop)),
            count
        );
        plan.total += cost;
        plan.copies += copies;
        plan.wanted += count;
        if (copies < count) plan.short.push({ card, copies, count });
        for (const { offer, qty } of picks) {
            let order = orders.get(offer.shop);
            if (!order)
                orders.set(
                    offer.shop,
                    (order = {
                        shop: offer.shop,
                        lines: [],
                        copies: 0,
                        subtotal: 0,
                        fromPrice: false
                    })
                );
            order.lines.push({ card, offer, qty });
            order.copies += qty;
            order.subtotal += qty * offer.price!;
            order.fromPrice ||= !!offer.fromPrice;
        }
    }
    plan.shops = [...orders.values()].sort((a, b) => b.subtotal - a.subtotal);
    return plan;
}

// Copies and cost of the cheapest plan from `allowed`, and the shops it actually buys from: planOrder without
// building the lines. Keep the two in step (ADR 0011).
function score(cards: PlanCard[], allowed: ReadonlySet<ShopId>) {
    let copies = 0;
    let total = 0;
    const used = new Set<ShopId>();
    for (const { count, offers } of cards) {
        let got = 0;
        for (const o of offers) {
            if (got >= count) break;
            if (!allowed.has(o.shop)) continue;
            const take = Math.min(count - got, o.stock ?? Infinity);
            total += take * o.price!;
            got += take;
            used.add(o.shop);
        }
        copies += got;
    }
    return { copies, total, used };
}

const better = (
    a: { copies: number; total: number },
    b: { copies: number; total: number }
) => a.copies > b.copies || (a.copies === b.copies && a.total < b.total);

export type PlanOption = { shops: ShopId[]; copies: number; total: number };

// The best plan for each number of shops: more copies first, then the lower total. Tries every combination of
// `candidates` (ADR 0011); a row is kept only if it beats the one before.
export function planOptions(
    cards: PlanCard[],
    candidates: ShopId[]
): PlanOption[] {
    const best: (PlanOption | undefined)[] = [];
    for (let mask = 1; mask < 1 << candidates.length; mask++) {
        const allowed = new Set(candidates.filter((_, i) => mask & (1 << i)));
        const s = score(cards, allowed);
        // a combination with an idle shop is a smaller one, tried on its own (ADR 0011)
        if (s.used.size !== allowed.size) continue;
        const k = allowed.size;
        if (!best[k] || better(s, best[k]!))
            best[k] = { shops: [...allowed], copies: s.copies, total: s.total };
    }
    const rows: PlanOption[] = [];
    for (const option of best)
        if (option && (!rows.length || better(option, rows.at(-1)!)))
            rows.push(option);
    return rows;
}

// What leaving `shop` out of `shops` would change: copies lost and the extra cost of buying elsewhere.
export function withoutShop(
    cards: PlanCard[],
    shops: ShopId[],
    shop: ShopId
): { copies: number; total: number } {
    const all = score(cards, new Set(shops));
    const rest = score(cards, new Set(shops.filter((s) => s !== shop)));
    return { copies: all.copies - rest.copies, total: rest.total - all.total };
}

// Shops that have something on the list, in `order`'s order: the planner's candidates.
export const shopsWithOffers = (cards: PlanCard[], order: ShopId[]) =>
    order.filter((s) => cards.some((c) => c.offers.some((o) => o.shop === s)));

// The traders and sale channels who have cards of the list, the one with the most first: their offers grouped per card.
export type TraderMatch = {
    username: string | null; // null: a chat's poster without one (ADR 0024)
    name: string;
    url: string; // their Telegram
    fromChannel: boolean; // a public sale channel, not a trader's list (ADR 0020)
    cards: { card: string; offers: CardResult[] }[];
};
export function traderMatches(
    entries: { count: number; result: SearchResult | null; card: string }[]
): TraderMatch[] {
    const traders = new Map<string, TraderMatch>();
    for (const { result } of mergeSameCard(entries)) {
        if (!result) continue;
        const { traders: lists, channels } = splitMatches(result);
        for (const offer of [...lists, ...channels]) {
            const { username, name, fromChannel } = offer.seller!;
            // a channel and a trader may share a username: keyed apart; a poster without one by the post that
            // opens their offer, so two people of the same name never merge
            const key =
                username === null
                    ? `post:${offer.url}`
                    : `${fromChannel ? 'channel' : 'trader'}:${username}`;
            let t = traders.get(key);
            if (!t)
                traders.set(
                    key,
                    (t = {
                        username,
                        name,
                        // a channel's offer opens its post; the heading opens the channel
                        url: fromChannel
                            ? `https://t.me/${username}`
                            : offer.url,
                        fromChannel: !!fromChannel,
                        cards: []
                    })
                );
            const last = t.cards.at(-1);
            if (last?.card === result.card) last.offers.push(offer);
            else t.cards.push({ card: result.card, offers: [offer] });
        }
    }
    return [...traders.values()].sort(
        (a, b) =>
            b.cards.length - a.cards.length ||
            (a.username ?? a.name).localeCompare(b.username ?? b.name)
    );
}
