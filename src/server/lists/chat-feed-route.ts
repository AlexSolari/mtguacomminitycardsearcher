import { createHash, timingSafeEqual } from 'node:crypto';
import {
    MAX_CHAT_FEED_BYTES,
    type Accepted,
    type ChatFeedIngest
} from '@/server/lists/chat-feed-ingest';
import { error } from '@/server/http/json-route';
import {
    RateLimiter,
    tooManyRequests,
    type Bucket
} from '@/server/http/rate-limiter';
import { readJson } from '@/server/http/read-body';

// Pushes one client may make over time. The bot pushes hourly, after each channel sync and shortly after a post with
// a list (at most one in 30 s), so a few a minute is real traffic. Every request counts, a wrong key too, so
// guessing the key is slow.
export const CHAT_FEED_BUCKETS: Bucket[] = [
    { capacity: 10, refillMs: 60_000 },
    { capacity: 120, refillMs: 3_600_000 }
];

// Compares through a hash, so the lengths match and the time doesn't tell how much of the key was right.
function keyMatches(given: string | null, key: string) {
    const digest = (s: string) => createHash('sha256').update(s).digest();
    return given !== null && timingSafeEqual(digest(given), digest(key));
}

// POST /api/chat-feed (ADR 0022): the trade chats' bot pushes its snapshot, with `X-API-Key: $CHATLISTS_API_KEY`.
// A wrong or missing key gets a 404, as the old feed gave, so the route doesn't show itself.
//   202 {counts, channels}  taken: the lists imported, the channels' offers queued (names go through Scryfall)
//   200 {ignored: 'stale'}  not newer than the last snapshot: a late retry; nothing to do
//   400 invalid, or 'future-date': dated ahead of our clock, so the bot's is wrong; 413 too large (the bot doesn't
//       retry these)
//   409 {error: 'wipe-guard', lost, channel, stored, incoming}  would wipe a channel's offers or the moderators'
//       picks (wipe-guard.ts); send `force` to mean it
export function chatFeedHandler(
    ingest: Pick<ChatFeedIngest, 'accept'>,
    apiKey: string,
    rate = new RateLimiter(CHAT_FEED_BUCKETS)
) {
    return async (req: Request, client: string): Promise<Response> => {
        const taken = rate.take(client);
        if (!taken.ok) return tooManyRequests(taken.retryAfterMs);
        if (!keyMatches(req.headers.get('x-api-key'), apiKey))
            return error('Not found', 404);
        if (
            Number(req.headers.get('content-length') ?? 0) > MAX_CHAT_FEED_BYTES
        )
            return error('too-large', 413);
        const body = await readJson(req, MAX_CHAT_FEED_BYTES);
        if (!body) return error('invalid', 400);
        const outcome: Accepted = ingest.accept(body);
        switch (outcome.result) {
            case 'invalid':
                return error('invalid', 400);
            case 'future':
                return error('future-date', 400);
            case 'stale':
                return Response.json({ ignored: 'stale' });
            case 'refused':
                return Response.json(
                    {
                        error: 'wipe-guard',
                        lost: outcome.lost,
                        channel: outcome.channel,
                        stored: outcome.stored,
                        incoming: outcome.incoming
                    },
                    { status: 409 }
                );
            case 'accepted':
                return Response.json(
                    { counts: outcome.counts, channels: outcome.channels },
                    { status: 202 }
                );
        }
    };
}
