import type { CardResult } from '@/shared/search-result';
import type { CardSearcher } from '@/server/search/card-searcher';
import type { ListOffer, ListStore } from '@/server/lists/list-store';
import type { ChannelOffer, ChannelStore } from '@/server/lists/channel-store';
import { LIST_SOURCES } from '@/server/lists/list-link';

// What traders' approved lists have of a card (see lists/list-refresher.ts, which keeps them up to date), and what
// approved sale channels' posts offer of it (ADR 0020, lists/channel-store.ts): another kind of seller's offer, from the
// same shop, shown in a group of its own.
// Unlike the shops' searchers, it fetches nothing: it reads the database, so it has no ShopClient and isn't cached
// (CachedCardSearcher). A list shows in search as soon as its first read is stored.
export class TraderListSearcher implements CardSearcher {
    readonly shop = 'traders';

    constructor(
        private readonly lists: Pick<ListStore, 'offers'>,
        private readonly channels?: Pick<ChannelStore, 'offers'>
    ) {}

    async search(card: string, _signal?: AbortSignal, fullName = card) {
        return [
            ...this.lists.offers(card, fullName).map(traderOffer),
            ...(this.channels?.offers(card, fullName) ?? []).map(channelOffer)
        ];
    }
}

// An offer of a sale channel's post as a search result: it opens the post, and asks the price the post names, which
// the site hasn't confirmed (`price` stays null, so it counts toward no best price or total).
export function channelOffer(o: ChannelOffer): CardResult {
    return {
        shop: 'traders',
        name: o.card,
        url: o.postUrl,
        image: o.image,
        price: null,
        askingUah: o.priceUah,
        stock: o.quantity,
        ...(o.foil && { foil: true }),
        ...(o.language && { language: o.language.toUpperCase() }),
        seller: {
            name: o.channelTitle,
            username: o.channel,
            list: o.postUrl,
            listTitle: null,
            updatedAt: o.editedAt ?? o.postedAt,
            printing: null,
            fromChannel: { channel: o.channelTitle, post: o.postUrl }
        }
    };
}

// A row of a trader's list as a search result: it opens the trader's Telegram (without a username, the chat post
// the list was found in: ADR 0024), and its price is Scryfall's in USD.
export function traderOffer(o: ListOffer): CardResult {
    const printing = [
        o.set?.toUpperCase(),
        o.collectorNumber && `#${o.collectorNumber}`,
        o.variant,
        o.finish === 'etched' && 'etched'
    ]
        .filter(Boolean)
        .join(' · ');
    return {
        shop: 'traders',
        name: o.name,
        url:
            o.username !== null
                ? `https://t.me/${o.username}`
                : (o.postUrl ?? LIST_SOURCES[o.source].link(o.ref)),
        image: o.image,
        price: null,
        stock: o.quantity,
        ...(o.finish !== 'nonfoil' && { foil: true }),
        ...(o.usd !== null && {
            usdPrice: o.usd,
            ...(o.approxPrice && { approxPrice: true }),
            ...(o.usdRate !== null && { usdRate: o.usdRate })
        }),
        seller: {
            name: o.displayName,
            username: o.username,
            list: LIST_SOURCES[o.source].link(o.ref),
            listTitle: o.title,
            updatedAt: o.fetchedAt,
            printing: printing || null,
            // until its poster signs in, a list from a chat says where it was found (ADR 0015)
            ...(!o.joined &&
                o.postUrl !== null && {
                    fromChat: { chat: o.chatTitle ?? '', post: o.postUrl }
                })
        }
    };
}
