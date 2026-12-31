import type {
    ChatImportOutcome,
    ChatListEntry,
    ListStore
} from '@/server/lists/list-store';
import type {
    ChannelOfferEntry,
    ChannelStore,
    ChannelUnclearEntry
} from '@/server/lists/channel-store';
import { MAX_CHANNEL_PRICE, MAX_CHANNEL_QUANTITY } from '@/shared/account';
import { properName } from '@/shared/matching';
import type { ListPrices } from '@/server/lists/list-prices';
import type { NameResolver } from '@/server/scryfall/name-resolver';
import { parseListLink } from '@/server/lists/list-link';
import { MAX_LISTS_PER_USER } from '@/server/lists/lists-route';
import { findWipe, type Wipe } from '@/server/lists/wipe-guard';
import { logger } from '@/server/observability/logger';

// Takes the snapshots the trade chats' bot pushes (POST /api/chat-feed, chat-feed-route.ts, ADR 0022): the sale
// lists it finds in public Telegram chats (ADR 0015), imported for review, and the offers of public sale channels
// (ADR 0020). The bot sends everything it knows each time.
//
//   {"generatedAt": 1797113500000, "force": false,
//    "lists": [{"telegramId": 2061…, "username": "poster", "displayName": "Poster",
//               "link": "https://manabox.app/decks/AaAH…", "postUrl": "https://t.me/mtgtradeukraine/104961",
//               "chatTitle": "Торговий майданчик MTG", "postedAt": 1797113463000}, …],
//    "offers": [{"name": "Stormwing Entity", "quantity": 4, "priceUah": 15, "foil": false, "language": null,
//                "note": null, "postUrl": "https://t.me/mtg_tradepost/3423", "channel": "mtg_tradepost",
//                "channelTitle": "MTG Tradepost", "postedAt": 1797000000000, "editedAt": null}, …],
//    "unclear": [{"postUrl": "https://t.me/mtg_tradepost/3418", "channel": "mtg_tradepost", "caption": "…",
//                 "reason": "mixed-lot", "postedAt": 1797000000000}, …]}
// `offers` and `unclear` are the single-card offers of public sale channels. Unlike the lists, a good snapshot
// replaces them: the channel's owner deletes a post when the card is sold. `generatedAt` is when the bot made it.
// A snapshot that isn't newer than the last one taken (a retry that arrives late) is ignored. One that would wipe
// a channel's offers or the moderators' picks (wipe-guard.ts) is refused, unless the bot sets `force`.

// The biggest body the route reads: 500 lists, 2000 offers and 500 captions come to about 2 MB.
export const MAX_CHAT_FEED_BYTES = 4 * 1024 * 1024;
// The feed's lists past this many are left out: they're newest first, and a few hundred bytes each.
export const MAX_CHAT_LISTS = 500;
// How far ahead of our clock a snapshot may be dated. One from a bot whose clock is wrong would otherwise make every
// later snapshot stale.
export const MAX_CLOCK_AHEAD_MS = 5 * 60_000;

// A list in the feed, as the bot writes it.
type ChatList = {
    telegramId: number; // the poster's: their sign-in finds the same id
    username: string | null; // without the @; buyers contact them there; null: the poster has none (ADR 0024)
    displayName: string;
    link: string; // the list, as posted
    postUrl: string; // https://t.me/<chat>/<message>, or a private chat's https://t.me/c/<chat id>/<message>
    chatTitle: string;
    postedAt: number; // ms
};

// Telegram's usernames: 5–32 letters, digits and underscores (a few old ones are 4)
const USERNAME = /^[A-Za-z0-9_]{4,32}$/;
// A public chat's post: https://t.me/<chat's username>/<message id>. Channels' offers come from public channels only.
const PUBLIC_POST = /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{3,31}\/\d{1,12}$/;
// A private chat's post, which opens only for the chat's members: https://t.me/c/<chat id>/<message id>. The bot
// sends lists from the private chats its owner chose (ADR 0024).
const PRIVATE_POST = /^https:\/\/t\.me\/c\/\d{1,16}\/\d{1,12}$/;
const MAX_NAME = 128;
// Channel offers and unclear posts kept from the feed, newest first.
export const MAX_CHANNEL_OFFERS = 2000;
export const MAX_CHANNEL_UNCLEAR = 500;
const MAX_NOTE = 200;
const MAX_CAPTION = 1000;
const CHANNEL_OF_POST = /^https:\/\/t\.me\/([^/]+)\//;

const text = (v: unknown) =>
    typeof v === 'string' && v.trim() && v.length <= MAX_NAME ? v.trim() : null;
const positive = (v: unknown) =>
    typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;

// One list of the feed, checked; null when anything in it is missing or malformed.
export function chatListEntry(value: unknown): ChatListEntry | null {
    if (typeof value !== 'object' || value === null) return null;
    const e = value as Partial<Record<keyof ChatList, unknown>>;
    const telegramId = positive(e.telegramId);
    const postedAt = positive(e.postedAt);
    const displayName = text(e.displayName);
    const chatTitle = text(e.chatTitle);
    const link = typeof e.link === 'string' ? parseListLink(e.link) : null;
    if (
        telegramId === null ||
        postedAt === null ||
        displayName === null ||
        chatTitle === null ||
        link === null ||
        (e.username !== null &&
            (typeof e.username !== 'string' || !USERNAME.test(e.username))) ||
        typeof e.postUrl !== 'string' ||
        !(PUBLIC_POST.test(e.postUrl) || PRIVATE_POST.test(e.postUrl))
    )
        return null;
    return {
        telegramId,
        username: e.username,
        displayName,
        link,
        postUrl: e.postUrl,
        chatTitle,
        postedAt
    };
}

// The channel in a feed entry: its post's channel, which the entry's own `channel` must agree with.
function channelOf(postUrl: unknown, channel: unknown): string | null {
    if (
        typeof postUrl !== 'string' ||
        !PUBLIC_POST.test(postUrl) ||
        typeof channel !== 'string'
    )
        return null;
    const fromPost = CHANNEL_OF_POST.exec(postUrl)![1]!.toLowerCase();
    return fromPost === channel.toLowerCase() ? fromPost : null;
}

export type RawChannelOffer = Omit<
    ChannelOfferEntry,
    'card' | 'fullName' | 'image'
>;

// One offer of the feed, checked; null when anything in it is missing or malformed.
export function channelOfferEntry(value: unknown): RawChannelOffer | null {
    if (typeof value !== 'object' || value === null) return null;
    const e = value as Record<string, unknown>;
    const channel = channelOf(e.postUrl, e.channel);
    const name = text(e.name);
    const channelTitle = text(e.channelTitle);
    const quantity = positive(e.quantity);
    const priceUah = positive(e.priceUah);
    const postedAt = positive(e.postedAt);
    const editedAt =
        e.editedAt === null || e.editedAt === undefined
            ? null
            : positive(e.editedAt);
    const language =
        e.language === null || e.language === undefined ? null : e.language;
    const note = e.note === null || e.note === undefined ? null : e.note;
    if (
        channel === null ||
        name === null ||
        channelTitle === null ||
        quantity === null ||
        quantity > MAX_CHANNEL_QUANTITY ||
        priceUah === null ||
        priceUah > MAX_CHANNEL_PRICE ||
        postedAt === null ||
        (e.editedAt != null && editedAt === null) ||
        typeof e.foil !== 'boolean' ||
        (language !== null &&
            !(typeof language === 'string' && /^[a-z]{2}$/.test(language))) ||
        (note !== null &&
            !(typeof note === 'string' && note.length <= MAX_NOTE))
    )
        return null;
    return {
        channel,
        channelTitle,
        postUrl: e.postUrl as string,
        name,
        quantity,
        priceUah,
        foil: e.foil,
        language: language as string | null,
        note: (note as string | null)?.trim() || null,
        postedAt,
        editedAt
    };
}

// One unclear post of the feed, checked; its caption is cut to MAX_CAPTION. Its channel's title may be missing.
export function channelUnclearEntry(
    value: unknown
): ChannelUnclearEntry | null {
    if (typeof value !== 'object' || value === null) return null;
    const e = value as Record<string, unknown>;
    const channel = channelOf(e.postUrl, e.channel);
    const postedAt = positive(e.postedAt);
    if (
        channel === null ||
        postedAt === null ||
        typeof e.caption !== 'string' ||
        typeof e.reason !== 'string' ||
        !/^[a-z-]{1,30}$/.test(e.reason)
    )
        return null;
    return {
        channel,
        channelTitle: text(e.channelTitle),
        postUrl: e.postUrl as string,
        caption: e.caption.slice(0, MAX_CAPTION),
        reason: e.reason,
        postedAt
    };
}

// What loading channel offers needs: where they go, and how card names are placed (the name resolver, so the index
// answers most and Scryfall the rest, within its limits).
export type ChannelFeed = {
    store: Pick<ChannelStore, 'replaceAll' | 'offerCounts' | 'pickedPosts'>;
    names: Required<NameResolver>;
    // gives the cards their Scryfall images (the lists' prices, which are cached); without it, offers have none
    images?: Pick<ListPrices, 'price'>;
    // told the usernames of channels seen for the first time, which wait for a moderator
    onNewChannels?: (channels: string[]) => void;
};

// Told when a snapshot added lists for review, with how many.
type OnAdded = (added: number) => void;

// The channels' part of a snapshot, checked, and how many entries it held before.
type ChannelSnapshot = {
    offers: RawChannelOffer[];
    unclear: ChannelUnclearEntry[];
    rawOffers: number;
    rawUnclear: number;
};

export type Accepted =
    | { result: 'invalid' }
    // dated more than MAX_CLOCK_AHEAD_MS ahead of our clock
    | { result: 'future' }
    // not newer than the last snapshot taken
    | { result: 'stale' }
    | ({ result: 'refused' } & Wipe)
    | {
          result: 'accepted';
          counts: Partial<Record<ChatImportOutcome | 'invalid', number>>;
          // whether the channels' offers were queued to replace what's stored
          channels: boolean;
      };

export class ChatFeedIngest {
    // the newest snapshot taken; a restart starts over
    private lastGeneratedAt = 0;
    // the channels' part waiting its turn (only the latest matters), and the pass working through them
    private queued: ChannelSnapshot | null = null;
    private running: Promise<void> | null = null;

    constructor(
        private readonly store: Pick<ListStore, 'importFromChat'>,
        private readonly onAdded: OnAdded,
        private readonly channels?: ChannelFeed,
        // told the lists to read now (ListStore.importFromChat's `revived`)
        private readonly onRevived?: (ids: number[]) => void
    ) {}

    // Takes one snapshot: checks it, imports its lists at once and queues its channels, whose names go through
    // Scryfall and may take a while. A snapshot refused as a wipe or for its date, or ignored as stale, changes
    // nothing.
    accept(feed: Record<string, unknown>, now = Date.now()): Accepted {
        const generatedAt = positive(feed.generatedAt);
        if (generatedAt === null || !Array.isArray(feed.lists))
            return { result: 'invalid' };
        const ahead = generatedAt - now;
        if (ahead > MAX_CLOCK_AHEAD_MS) {
            logger.error('chat feed snapshot dated in the future', {
                aheadSeconds: Math.round(ahead / 1000)
            });
            return { result: 'future' };
        }
        if (generatedAt <= this.lastGeneratedAt) return { result: 'stale' };
        const channels = this.channelSnapshot(feed);
        if (channels && feed.force !== true) {
            const { store } = this.channels!;
            const wipe = findWipe(
                store.offerCounts(),
                store.pickedPosts(),
                channels
            );
            if (wipe) {
                logger.error('chat feed snapshot refused as a wipe', wipe);
                return { result: 'refused', ...wipe };
            }
        }
        const lists = feed.lists;
        if (lists.length > MAX_CHAT_LISTS)
            logger.warn('chat feed has too many lists', {
                lists: lists.length,
                kept: MAX_CHAT_LISTS
            });
        const entries = lists.slice(0, MAX_CHAT_LISTS).map(chatListEntry);
        const valid = entries.filter((e) => e !== null);
        const { outcomes, newUsers, revived } = this.store.importFromChat(
            valid,
            MAX_LISTS_PER_USER,
            now
        );
        // only now: if the import throws, the bot's retry of this snapshot must not be stale
        this.lastGeneratedAt = generatedAt;
        const counts: Partial<Record<ChatImportOutcome | 'invalid', number>> =
            {};
        if (valid.length < entries.length)
            counts.invalid = entries.length - valid.length;
        for (const outcome of outcomes)
            counts[outcome] = (counts[outcome] ?? 0) + 1;
        logger.info('chat lists loaded', {
            lists: entries.length,
            newUsers,
            ...counts
        });
        if (revived.length) this.onRevived?.(revived);
        if (counts.added) this.onAdded(counts.added);
        if (channels) this.queue(channels);
        return { result: 'accepted', counts, channels: channels !== null };
    }

    // Resolves when the channels' queued snapshots are all applied. Never rejects.
    idle(): Promise<void> {
        return this.running ?? Promise.resolve();
    }

    // The snapshot's channels, checked; null when the site has no channels store, or the snapshot has no `offers` and
    // `unclear` (an older bot), which replace nothing.
    private channelSnapshot(
        feed: Record<string, unknown>
    ): ChannelSnapshot | null {
        const { offers, unclear } = feed;
        if (!this.channels || !Array.isArray(offers) || !Array.isArray(unclear))
            return null;
        const rawOffers = offers
            .slice(0, MAX_CHANNEL_OFFERS)
            .map(channelOfferEntry);
        const rawUnclear = unclear
            .slice(0, MAX_CHANNEL_UNCLEAR)
            .map(channelUnclearEntry);
        return {
            offers: rawOffers.filter((o) => o !== null),
            unclear: rawUnclear.filter((u) => u !== null),
            rawOffers: rawOffers.length,
            rawUnclear: rawUnclear.length
        };
    }

    // One pass at a time, and a snapshot that arrives while one is going replaces any still waiting: only the
    // newest is worth applying.
    private queue(snapshot: ChannelSnapshot) {
        this.queued = snapshot;
        this.running ??= this.drain().finally(() => {
            this.running = null;
        });
    }

    private async drain() {
        while (this.queued) {
            const snapshot = this.queued;
            this.queued = null;
            await this.loadChannels(snapshot);
        }
    }

    // The channels' offers. A snapshot whose card names couldn't be looked up replaces nothing: the bot's next push
    // tries again, and what's there stays.
    private async loadChannels({
        offers: valid,
        unclear: unclearPosts,
        rawOffers,
        rawUnclear
    }: ChannelSnapshot) {
        if (!this.channels) return;
        try {
            const resolved = await Promise.all(
                this.channels.names.resolveAll(
                    valid.map((o) => o.name),
                    undefined,
                    { oneByOne: true }
                )
            );
            if (resolved.some((r) => r.unavailable)) {
                logger.warn(
                    'channel offers not loaded, card names unavailable',
                    {
                        offers: valid.length
                    }
                );
                return;
            }
            const placed: ChannelOfferEntry[] = [];
            const unplaced: ChannelUnclearEntry[] = [];
            valid.forEach((o, i) => {
                const r = resolved[i]!;
                if (r.foundBy)
                    placed.push({
                        ...o,
                        card: properName(r.name, r.fullName),
                        fullName: r.fullName,
                        image: null
                    });
                else
                    unplaced.push({
                        channel: o.channel,
                        channelTitle: o.channelTitle,
                        postUrl: o.postUrl,
                        caption: o.name,
                        reason: 'name-not-found',
                        postedAt: o.postedAt,
                        // the post did say what it asks: the moderator picking its card starts from that
                        suggestion: {
                            quantity: o.quantity,
                            priceUah: o.priceUah,
                            foil: o.foil
                        }
                    });
            });
            const images = await this.imagesOf(placed);
            for (const o of placed) o.image = images.get(o.card) ?? null;
            const { newChannels } = this.channels.store.replaceAll(placed, [
                ...unclearPosts,
                ...unplaced
            ]);
            logger.info('channel offers loaded', {
                offers: placed.length,
                unclear: unclearPosts.length + unplaced.length,
                invalid:
                    rawOffers -
                    valid.length +
                    (rawUnclear - unclearPosts.length),
                newChannels: newChannels.length
            });
            if (newChannels.length) this.channels.onNewChannels?.(newChannels);
        } catch (err) {
            logger.warn('channel offers failed', { error: err });
        }
    }

    // Scryfall's image of each distinct card. A failure leaves the offers without images, not out of search: the next
    // snapshot tries again.
    private async imagesOf(placed: ChannelOfferEntry[]) {
        const images = new Map<string, string>();
        if (!this.channels?.images || placed.length === 0) return images;
        const cards = [...new Set(placed.map((o) => o.card))];
        try {
            const priced = await this.channels.images.price(
                cards.map((name) => ({
                    name,
                    quantity: 1,
                    finish: 'nonfoil' as const
                }))
            );
            for (const card of priced)
                if (card.image) images.set(card.name, card.image);
        } catch (err) {
            logger.warn('channel offers loaded without images', {
                error: err
            });
        }
        return images;
    }
}
