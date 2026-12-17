import type { ModeratedChannel } from '@/shared/account';
import type { ChannelStore } from '@/server/lists/channel-store';
import { sessionGuard, type SessionAuth } from '@/server/auth/signed-in';
import { error, noContent, noStore } from '@/server/http/json-route';
import { readJson, SMALL_BODY_BYTES } from '@/server/http/read-body';
import { logger } from '@/server/observability/logger';

// Moderators' side of the sale channels whose posts offer single cards (ADR 0020). Both need a moderator's session;
// writes take JSON only, as in lists-route.ts.
//   GET  /api/admin/channels             → ModeratedChannel[]: pending ones first, each with its newest unclear posts
//   POST /api/admin/channels/:username {status} → 204: 'approved' puts its offers in search, 'rejected' removes them

// a Telegram channel's username, as the store keeps it
const USERNAME = /^[a-z][a-z0-9_]{3,31}$/;

export function channelsHandlers(
    channels: ChannelStore,
    auth: SessionAuth,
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
        }, true)
    };
}
