import type { Database } from 'bun:sqlite';
import type {
    ChannelStatus,
    ModeratedChannel,
    UnclearPost
} from '@/shared/account';
import { normalize } from '@/shared/matching';

// Single-card offers from public Telegram sale channels (ADR 0020), as the chats' bot's feed gives them. The feed
// is authoritative: each good load replaces a channel's offers and unclear posts, so a post the owner deleted (the
// card sold) disappears. A channel seen for the first time waits for a moderator; only approved channels' offers
// reach search.

// An offer of the feed, with the card Scryfall's names make of it (the loader resolves them).
export type ChannelOfferEntry = {
    channel: string; // lower-case username
    channelTitle: string;
    postUrl: string;
    name: string; // as the post wrote it
    card: string; // the name shops are searched by (ResolvedName.name)
    fullName: string; // Scryfall's name for the whole card (ResolvedName.fullName)
    quantity: number;
    priceUah: number; // per copy
    foil: boolean;
    language: string | null;
    note: string | null;
    image: string | null; // Scryfall's image of the card
    postedAt: number;
    editedAt: number | null;
};

export type ChannelUnclearEntry = {
    channel: string;
    channelTitle: string | null; // an older feed's unclear posts have none
    postUrl: string;
    caption: string;
    reason: string;
    postedAt: number;
};

// An approved channel's offer for a card, for search.
export type ChannelOffer = {
    channel: string;
    channelTitle: string;
    postUrl: string;
    card: string;
    image: string | null;
    quantity: number;
    priceUah: number;
    foil: boolean;
    language: string | null;
    postedAt: number;
    editedAt: number | null;
};

// How many unclear posts of a channel moderators are shown.
export const UNCLEAR_SHOWN = 50;

export class ChannelStore {
    constructor(private readonly db: Database) {}

    // The feed's offers and unclear posts, in one transaction. Returns the channels seen for the first time. A
    // channel the feed no longer mentions has nothing on offer now, so its rows go too. A rejected channel's are
    // never kept.
    replaceAll(
        offers: ChannelOfferEntry[],
        unclear: ChannelUnclearEntry[],
        now = Date.now()
    ): { newChannels: string[] } {
        const channels = new Map<string, string | null>();
        // an offer's title is the channel's own; an unclear post's may only be its name (the loader's fallback)
        for (const e of offers) channels.set(e.channel, e.channelTitle);
        for (const e of unclear)
            if (!channels.has(e.channel))
                channels.set(e.channel, e.channelTitle);
        const newChannels: string[] = [];
        this.db.transaction(() => {
            const known = new Map(
                this.db
                    .query<{ username: string; status: ChannelStatus }, []>(
                        'SELECT username, status FROM channels'
                    )
                    .all()
                    .map((c) => [c.username, c.status])
            );
            for (const [username, title] of channels) {
                if (known.has(username)) {
                    // an untitled load (only unclear posts, from an older feed) keeps the title it has
                    if (title)
                        this.db
                            .query(
                                'UPDATE channels SET title = ? WHERE username = ?'
                            )
                            .run(title, username);
                } else {
                    this.db
                        .query(
                            "INSERT INTO channels (username, title, status, first_seen_at) VALUES (?, ?, 'pending', ?)"
                        )
                        .run(username, title ?? username, now);
                    known.set(username, 'pending');
                    newChannels.push(username);
                }
            }
            this.db.run('DELETE FROM channel_offers');
            this.db.run('DELETE FROM channel_unclear');
            const addOffer = this.db.query(
                `INSERT INTO channel_offers (channel, post_url, name, card, name_key, full_key, quantity, price_uah,
                                             foil, language, note, posted_at, edited_at, image)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const o of offers) {
                if (known.get(o.channel) === 'rejected') continue;
                addOffer.run(
                    o.channel,
                    o.postUrl,
                    o.name,
                    o.card,
                    normalize(o.card),
                    normalize(o.fullName),
                    o.quantity,
                    o.priceUah,
                    o.foil ? 1 : 0,
                    o.language,
                    o.note,
                    o.postedAt,
                    o.editedAt,
                    o.image
                );
            }
            const addUnclear = this.db.query(
                `INSERT INTO channel_unclear (channel, post_url, caption, reason, posted_at) VALUES (?, ?, ?, ?, ?)`
            );
            for (const u of unclear) {
                if (known.get(u.channel) === 'rejected') continue;
                addUnclear.run(
                    u.channel,
                    u.postUrl,
                    u.caption,
                    u.reason,
                    u.postedAt
                );
            }
        })();
        return { newChannels };
    }

    // What approved channels offer of a card. `card` and `fullName` as the searchers get them (CardSearcher). The
    // cheapest first.
    offers(card: string, fullName = card): ChannelOffer[] {
        const keys = [normalize(card), normalize(fullName)];
        return this.db
            .query<
                Omit<ChannelOffer, 'foil'> & { foil: number },
                [string, string, string, string]
            >(
                `SELECT o.channel, c.title AS channelTitle, o.post_url AS postUrl, o.card, o.image, o.quantity,
                        o.price_uah AS priceUah, o.foil, o.language, o.posted_at AS postedAt,
                        o.edited_at AS editedAt
                 FROM channel_offers o JOIN channels c ON c.username = o.channel
                 WHERE (o.name_key IN (?, ?) OR o.full_key IN (?, ?)) AND c.status = 'approved'
                 ORDER BY o.price_uah, o.posted_at DESC, o.id`
            )
            .all(keys[0]!, keys[1]!, keys[0]!, keys[1]!)
            .map((r) => ({ ...r, foil: r.foil === 1 }));
    }

    // Every channel, pending ones first, with what it offers and its newest unclear posts (for /admin).
    channels(): ModeratedChannel[] {
        const rows = this.db
            .query<
                Omit<
                    ModeratedChannel,
                    'unclear' | 'unclearCount' | 'offers'
                > & {
                    offers: number;
                    unclearCount: number;
                },
                []
            >(
                `SELECT c.username, c.title, c.status, c.first_seen_at AS firstSeenAt, c.reviewed_at AS reviewedAt,
                        (SELECT count(*) FROM channel_offers WHERE channel = c.username) AS offers,
                        (SELECT count(*) FROM channel_unclear WHERE channel = c.username) AS unclearCount
                 FROM channels c
                 ORDER BY c.status <> 'pending', c.first_seen_at, c.username`
            )
            .all();
        const unclear = this.db.query<UnclearPost, [string, number]>(
            `SELECT post_url AS post, caption, reason, posted_at AS postedAt FROM channel_unclear
             WHERE channel = ? ORDER BY posted_at DESC, id LIMIT ?`
        );
        return rows.map((r) => ({
            ...r,
            unclear: unclear.all(r.username, UNCLEAR_SHOWN)
        }));
    }

    // A moderator's decision on a channel. Rejecting one removes what it offers. False for a channel we don't have.
    review(
        username: string,
        status: 'approved' | 'rejected',
        now = Date.now()
    ): boolean {
        return this.db.transaction(() => {
            const changed = this.db
                .query(
                    'UPDATE channels SET status = ?, reviewed_at = ? WHERE username = ?'
                )
                .run(status, now, username).changes;
            if (changed && status === 'rejected') {
                this.db
                    .query('DELETE FROM channel_offers WHERE channel = ?')
                    .run(username);
                this.db
                    .query('DELETE FROM channel_unclear WHERE channel = ?')
                    .run(username);
            }
            return changed > 0;
        })();
    }
}
