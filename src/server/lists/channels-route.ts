import {
    MAX_CHANNEL_PRICE,
    MAX_CHANNEL_QUANTITY,
    type ModeratedChannel,
    type PickError
} from '@/shared/account';
import { properName } from '@/shared/matching';
import type { ChannelStore } from '@/server/lists/channel-store';
import type { ListPrices } from '@/server/lists/list-prices';
import type { NameResolver } from '@/server/scryfall/name-resolver';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { error, noContent, noStore } from '@/server/http/json-route';
import { readJson, SMALL_BODY_BYTES } from '@/server/http/read-body';
import { logger } from '@/server/observability/logger';

// Moderators' side of the sale channels whose posts offer single cards (ADR 0020). All need a moderator's session;
// writes take JSON only, as in lists-route.ts.
//   GET    /api/admin/channels             → ModeratedChannel[]: pending ones first, each with its cards and newest
//                                            unclear posts
//   POST   /api/admin/channels/:username {status} → 204: 'approved' puts its offers in search, 'rejected' removes them
//   POST   /api/admin/channel-picks {post, caption, card, quantity, priceUah, foil} → 204: the card an unclear post
//          offers, which later loads keep while the post stays unclear. Errors: { error: PickError }
//   DELETE /api/admin/channel-picks {post, caption} → 204: takes a pick back

// a Telegram channel's username, as the store keeps it
const USERNAME = /^[a-z][a-z0-9_]{3,31}$/;
const POST = /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{3,31}\/\d{1,12}$/;
const MAX_NAME = 128;
// the feed's captions are cut to this (chat-feed-ingest.ts)
const MAX_CAPTION = 1000;

const pickError = (code: PickError, status: number) =>
    Response.json({ error: code }, { status });

const whole = (v: unknown, max: number) =>
    typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= max
        ? v
        : null;

export function channelsHandlers(
    channels: ChannelStore,
    auth: SessionAuth,
    // how a picked card is placed: the name resolver, and Scryfall's image of it
    picking: {
        names: Pick<NameResolver, 'resolve'>;
        images?: Pick<ListPrices, 'price'>;
    },
    now = () => Date.now()
) {
    const signedIn = sessionGuard(auth);
    return {
        list: signedIn(() => {
            const body: ModeratedChannel[] = channels.channels();
            return Response.json(body, { headers: noStore });
        }, true),

        review: signedIn(async (user, req, username: string) => {
            const status = (await readJson(req, SMALL_BODY_BYTES))?.status;
            if (status !== 'approved' && status !== 'rejected')
                return error('Unknown status', 400);
            const channel = username.toLowerCase();
            if (
                !USERNAME.test(channel) ||
                !channels.review(channel, status, now())
            )
                return error('Not found', 404);
            logger.info('channel reviewed', {
                channel,
                status,
                moderator: user.id
            });
            return noContent();
        }, true),

        pick: signedIn(async (user, req) => {
            const body = await readJson(req, SMALL_BODY_BYTES);
            const post = body?.post;
            const caption = body?.caption;
            const name = typeof body?.card === 'string' ? body.card.trim() : '';
            const quantity = whole(body?.quantity, MAX_CHANNEL_QUANTITY);
            const priceUah = whole(body?.priceUah, MAX_CHANNEL_PRICE);
            if (
                typeof post !== 'string' ||
                !POST.test(post) ||
                typeof caption !== 'string' ||
                caption.length > MAX_CAPTION ||
                !name ||
                name.length > MAX_NAME ||
                quantity === null ||
                priceUah === null ||
                typeof body?.foil !== 'boolean'
            )
                return pickError('invalid', 400);

            const resolved = await picking.names.resolve(name);
            if (resolved.unavailable) return pickError('unavailable', 503);
            if (!resolved.foundBy) return pickError('unknown-card', 422);
            const card = properName(resolved.name, resolved.fullName);
            let image: string | null = null;
            try {
                const [priced] =
                    (await picking.images?.price([
                        { name: card, quantity: 1, finish: 'nonfoil' }
                    ])) ?? [];
                image = priced?.image ?? null;
            } catch (err) {
                // the card is still offered, without a picture
                logger.warn('picked card has no image', { error: err });
            }
            if (
                !channels.pick(
                    {
                        post,
                        caption,
                        card,
                        fullName: resolved.fullName,
                        image,
                        quantity,
                        priceUah,
                        foil: body.foil
                    },
                    user.id,
                    now()
                )
            )
                return pickError('no-post', 404);
            logger.info('channel post picked', {
                post,
                card,
                moderator: user.id
            });
            return noContent();
        }, true),

        unpick: signedIn(async (user, req) => {
            const body = await readJson(req, SMALL_BODY_BYTES);
            if (
                typeof body?.post !== 'string' ||
                typeof body?.caption !== 'string' ||
                !channels.unpick(body.post, body.caption)
            )
                return error('Not found', 404);
            logger.info('channel pick removed', {
                post: body.post,
                moderator: user.id
            });
            return noContent();
        }, true)
    };
}
