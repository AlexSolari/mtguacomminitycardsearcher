import type { Database } from 'bun:sqlite';
import type {
    ChannelCard,
    ChannelStatus,
    ModeratedChannel,
    PickedCard,
    UnclearPost
} from '@/shared/account';
import { normalize } from '@/shared/matching';

// Single-card offers from public Telegram sale channels (ADR 0020), as the chats' bot's feed gives them. The feed
// is authoritative: each good load replaces a channel's offers and unclear posts, so a post the owner deleted (the
// card sold) disappears. A channel seen for the first time waits for a moderator; only approved channels' offers
// reach search. A moderator can pick the card an unclear post offers: a pick survives the reloads for as long as the
// post stays unclear and says the same, and is dropped with it (the owner deleted the post, or edited it so the bot
// reads it) or when its price, quantity or finish changes.

// An offer of the feed, with the card Scryfall's names make of it (the loader resolves them).
export type ChannelOfferEntry = {
    channel: string; // lower-case username
    channelTitle: string;
    postUrl: string;
    name: string; // as the post wrote it
    card: string; // Scryfall's name for the card, or the face the post named (properName)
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
    // what the post said of its price, when it named a card nothing could place: the moderator's form starts from it
    suggestion?: Omit<PickedCard, 'card'> | null;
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

// How many unclear posts, and how many cards, of a channel moderators are shown.
export const UNCLEAR_SHOWN = 50;
export const CARDS_SHOWN = 100;

// A moderator's pick for an unclear post: the card as Scryfall names it, and what it's offered at.
export type ChannelPick = PickedCard & {
    post: string;
    caption: string;
    fullName: string;
    image: string | null;
};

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
            const saidBefore = this.saidOfPicks();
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
                `INSERT INTO channel_unclear (channel, post_url, caption, reason, posted_at, quantity, price_uah, foil)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const u of unclear) {
                if (known.get(u.channel) === 'rejected') continue;
                addUnclear.run(
                    u.channel,
                    u.postUrl,
                    u.caption,
                    u.reason,
                    u.postedAt,
                    u.suggestion?.quantity ?? null,
                    u.suggestion?.priceUah ?? null,
                    u.suggestion ? (u.suggestion.foil ? 1 : 0) : null
                );
            }
            // a pick stays while its post is still unclear
            this.db.run(
                `DELETE FROM channel_picks WHERE NOT EXISTS (
                     SELECT 1 FROM channel_unclear u
                     WHERE u.post_url = channel_picks.post_url AND u.caption = channel_picks.caption)`
            );
            // and says the same: a new price is the owner's, so the moderator's is out of date
            for (const [key, { post, caption, said }] of this.saidOfPicks())
                if (said !== saidBefore.get(key)?.said)
                    this.unpick(post, caption);
        })();
        return { newChannels };
    }

    // What each picked post says of its price: the quantity, price and finish of its unclear entries with the pick's
    // caption (a post may name a card twice, say in foil too). Null when it says none.
    private saidOfPicks() {
        const rows = this.db
            .query<{ post: string; caption: string; said: string | null }, []>(
                `SELECT p.post_url AS post, p.caption, (
                     SELECT group_concat(line, ' ' ORDER BY line) FROM (
                         SELECT u.quantity || '/' || u.price_uah || '/' || u.foil AS line FROM channel_unclear u
                         WHERE u.post_url = p.post_url AND u.caption = p.caption)) AS said
                 FROM channel_picks p`
            )
            .all();
        return new Map(rows.map((r) => [`${r.post}\n${r.caption}`, r]));
    }

    // What approved channels offer of a card, what the bot read from posts and what moderators picked. `card` and
    // `fullName` as the searchers get them (CardSearcher). The cheapest first.
    offers(card: string, fullName = card): ChannelOffer[] {
        const keys = [normalize(card), normalize(fullName)];
        return this.db
            .query<Omit<ChannelOffer, 'foil'> & { foil: number }, string[]>(
                `SELECT o.channel, c.title AS channelTitle, o.post_url AS postUrl, o.card, o.image, o.quantity,
                        o.price_uah AS priceUah, o.foil, o.language, o.posted_at AS postedAt,
                        o.edited_at AS editedAt
                 FROM channel_offers o JOIN channels c ON c.username = o.channel
                 WHERE (o.name_key IN (?, ?) OR o.full_key IN (?, ?)) AND c.status = 'approved'
                 UNION ALL
                 SELECT p.channel, c.title, p.post_url, p.card, p.image, p.quantity, p.price_uah, p.foil, NULL,
                        p.posted_at, NULL
                 FROM channel_picks p JOIN channels c ON c.username = p.channel
                 WHERE (p.name_key IN (?, ?) OR p.full_key IN (?, ?)) AND c.status = 'approved'
                 ORDER BY priceUah, postedAt DESC`
            )
            .all(...keys, ...keys, ...keys, ...keys)
            .map((r) => ({ ...r, foil: r.foil === 1 }));
    }

    // How many offers each channel has, for the feed's wipe guard (ADR 0022).
    offerCounts(): Map<string, number> {
        return new Map(
            this.db
                .query<{ channel: string; n: number }, []>(
                    'SELECT channel, count(*) AS n FROM channel_offers GROUP BY channel'
                )
                .all()
                .map((r) => [r.channel, r.n])
        );
    }

    // The unclear posts moderators picked cards for, for the same guard.
    pickedPosts(): { post: string; caption: string }[] {
        return this.db
            .query<{ post: string; caption: string }, []>(
                'SELECT post_url AS post, caption FROM channel_picks'
            )
            .all();
    }

    // Every channel, pending ones first, with the cards it offers and its newest unclear posts (for /admin).
    channels(): ModeratedChannel[] {
        const rows = this.db
            .query<
                Omit<
                    ModeratedChannel,
                    'unclear' | 'unclearCount' | 'offers' | 'cards'
                > & {
                    offers: number;
                    unclearCount: number;
                },
                []
            >(
                `SELECT c.username, c.title, c.status, c.first_seen_at AS firstSeenAt, c.reviewed_at AS reviewedAt,
                        (SELECT count(*) FROM channel_offers WHERE channel = c.username)
                            + (SELECT count(*) FROM channel_picks WHERE channel = c.username) AS offers,
                        (SELECT count(*) FROM channel_unclear u WHERE u.channel = c.username AND NOT EXISTS (
                            SELECT 1 FROM channel_picks p WHERE p.post_url = u.post_url AND p.caption = u.caption)
                        ) AS unclearCount
                 FROM channels c
                 ORDER BY c.status <> 'pending', c.first_seen_at, c.username`
            )
            .all();
        type UnclearRow = Omit<UnclearPost, 'suggestion' | 'pick'> & {
            quantity: number | null;
            priceUah: number | null;
            foil: number | null;
            pickCard: string | null;
            pickQuantity: number | null;
            pickPrice: number | null;
            pickFoil: number | null;
        };
        const unclear = this.db.query<UnclearRow, [string, number]>(
            `SELECT u.post_url AS post, u.caption, u.reason, u.posted_at AS postedAt, u.quantity, u.price_uah AS priceUah,
                    u.foil, p.card AS pickCard, p.quantity AS pickQuantity, p.price_uah AS pickPrice,
                    p.foil AS pickFoil
             FROM channel_unclear u
                 LEFT JOIN channel_picks p ON p.post_url = u.post_url AND p.caption = u.caption
             WHERE u.channel = ? ORDER BY p.card IS NOT NULL, u.posted_at DESC, u.id LIMIT ?`
        );
        const cards = this.db.query<
            Omit<ChannelCard, 'foil' | 'manual'> & {
                foil: number;
                manual: number;
            },
            [string, string, number]
        >(
            `SELECT post_url AS post, card, image, quantity, price_uah AS priceUah, foil, posted_at AS postedAt,
                    0 AS manual
             FROM channel_offers WHERE channel = ?
             UNION ALL
             SELECT post_url, card, image, quantity, price_uah, foil, posted_at, 1
             FROM channel_picks WHERE channel = ?
             ORDER BY postedAt DESC, post LIMIT ?`
        );
        return rows.map((r) => ({
            ...r,
            cards: cards.all(r.username, r.username, CARDS_SHOWN).map((c) => ({
                ...c,
                foil: c.foil === 1,
                manual: c.manual === 1
            })),
            unclear: unclear.all(r.username, UNCLEAR_SHOWN).map((u) => ({
                post: u.post,
                caption: u.caption,
                reason: u.reason,
                postedAt: u.postedAt,
                suggestion:
                    u.quantity !== null &&
                    u.priceUah !== null &&
                    u.foil !== null
                        ? {
                              quantity: u.quantity,
                              priceUah: u.priceUah,
                              foil: u.foil === 1
                          }
                        : null,
                pick:
                    u.pickCard !== null
                        ? {
                              card: u.pickCard,
                              quantity: u.pickQuantity!,
                              priceUah: u.pickPrice!,
                              foil: u.pickFoil === 1
                          }
                        : null
            }))
        }));
    }

    // A moderator's card for an unclear post (named by its post and caption, as `channels()` lists them), replacing an
    // earlier pick. Kept across the feed's reloads while the post is unclear. False when no such post is unclear.
    pick(pick: ChannelPick, moderator: number, now = Date.now()): boolean {
        const post = this.db
            .query<{ channel: string; postedAt: number }, [string, string]>(
                'SELECT channel, posted_at AS postedAt FROM channel_unclear WHERE post_url = ? AND caption = ?'
            )
            .get(pick.post, pick.caption);
        if (!post) return false;
        this.db
            .query(
                `INSERT OR REPLACE INTO channel_picks (post_url, caption, channel, card, image, name_key, full_key,
                                                       quantity, price_uah, foil, posted_at, picked_at, picked_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                pick.post,
                pick.caption,
                post.channel,
                pick.card,
                pick.image,
                normalize(pick.card),
                normalize(pick.fullName),
                pick.quantity,
                pick.priceUah,
                pick.foil ? 1 : 0,
                post.postedAt,
                now,
                moderator
            );
        return true;
    }

    // Takes a pick back: the post is unclear again. False when it had none.
    unpick(post: string, caption: string): boolean {
        return (
            this.db
                .query(
                    'DELETE FROM channel_picks WHERE post_url = ? AND caption = ?'
                )
                .run(post, caption).changes > 0
        );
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
            if (changed && status === 'rejected')
                for (const table of [
                    'channel_offers',
                    'channel_unclear',
                    'channel_picks'
                ])
                    this.db
                        .query(`DELETE FROM ${table} WHERE channel = ?`)
                        .run(username);
            return changed > 0;
        })();
    }
}
