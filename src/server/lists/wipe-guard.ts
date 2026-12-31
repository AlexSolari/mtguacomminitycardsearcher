import type {
    ChannelOfferEntry,
    ChannelUnclearEntry
} from '@/server/lists/channel-store';

// Whether a chat feed snapshot would empty what the channels have, as one from a bot whose parser broke would
// (ADR 0022 §4). Each snapshot replaces the channels' offers, and drops moderators' picks whose posts it lacks.

// With this many offers stored, losing over half of them at once is a wipe. Fewer may sell out freely.
export const WIPE_GUARD_MIN = 10;
// The same for moderators' picks. Fewer, since nothing brings a pick back, but not one: a picked card may just sell.
export const PICK_GUARD_MIN = 3;

export type Wipe = {
    lost: 'offers' | 'picks';
    channel: string | null; // the channel that would lose its offers; null: all of them together, or the picks
    stored: number;
    incoming: number; // how many of them the snapshot still has
};

// `stored`: how many offers each channel has; a rejected one has none, so what the bot sends for it counts for
// nothing. `picks`: the posts moderators picked cards for.
export function findWipe(
    stored: ReadonlyMap<string, number>,
    picks: { post: string; caption: string }[],
    snapshot: {
        offers: Pick<ChannelOfferEntry, 'channel' | 'postUrl'>[];
        unclear: Pick<ChannelUnclearEntry, 'postUrl' | 'caption'>[];
    }
): Wipe | null {
    const halved = (had: number, has: number, min: number) =>
        had >= min && has * 2 < had;

    const incoming = new Map<string, number>();
    for (const { channel } of snapshot.offers)
        incoming.set(channel, (incoming.get(channel) ?? 0) + 1);
    let had = 0;
    let has = 0;
    for (const [channel, count] of stored) {
        const now = incoming.get(channel) ?? 0;
        if (halved(count, now, WIPE_GUARD_MIN))
            return { lost: 'offers', channel, stored: count, incoming: now };
        had += count;
        // one channel's new offers don't make up for another's lost ones
        has += Math.min(count, now);
    }
    // small channels, each free to sell out, emptied together
    if (halved(had, has, WIPE_GUARD_MIN))
        return { lost: 'offers', channel: null, stored: had, incoming: has };

    // a pick stays with its unclear post while the caption is the same; one whose post the bot now reads isn't lost
    const key = (post: string, caption: string) => `${post}\n${caption}`;
    const unclear = new Set(
        snapshot.unclear.map((u) => key(u.postUrl, u.caption))
    );
    const read = new Set(snapshot.offers.map((o) => o.postUrl));
    const kept = picks.filter(
        (p) => unclear.has(key(p.post, p.caption)) || read.has(p.post)
    ).length;
    if (halved(picks.length, kept, PICK_GUARD_MIN))
        return {
            lost: 'picks',
            channel: null,
            stored: picks.length,
            incoming: kept
        };
    return null;
}
