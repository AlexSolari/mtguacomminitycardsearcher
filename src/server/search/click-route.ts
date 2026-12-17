import { SpanKind, type Attributes } from '@opentelemetry/api';
import type { OfferClick, OfferGroup } from '@/shared/search-result';
import { SHOP_INFO, type ShopId } from '@/shared/shops';
import { requestContext, tracer } from '@/server/observability/tracing';
import type { VisitorIds } from '@/server/observability/visitor-id';
import { logger } from '@/server/observability/logger';
import {
    RateLimiter,
    tooManyRequests,
    type Bucket
} from '@/server/http/rate-limiter';
import { readText } from '@/server/http/read-body';

export const MAX_CLICK_BYTES = 1024;
const MAX_CARD_LENGTH = 200;

// Clicks one client may record over time. A person opens a few offers a minute; each click is a span, and Sentry
// counts every span against the plan's quota, so a script posting clicks would otherwise spend it (and skew counts).
export const CLICK_BUCKETS: Bucket[] = [
    { capacity: 30, refillMs: 60_000 },
    { capacity: 300, refillMs: 3_600_000 }
];

const GROUPS = new Set<OfferGroup>([
    'exact',
    'auctions',
    'traders',
    'channels',
    'other',
    'art',
    'manual'
]);
const VIEWS = new Set<OfferClick['view']>(['grid', 'table', 'plan']);

export function parseClick(text: string): OfferClick | null {
    let body: Partial<Record<keyof OfferClick, unknown>> | null;
    try {
        body = JSON.parse(text);
    } catch {
        return null;
    }
    if (typeof body !== 'object' || body === null) return null;
    const { shop, card, group, view, best, price } = body;
    const valid =
        typeof shop === 'string' &&
        Object.hasOwn(SHOP_INFO, shop) &&
        typeof card === 'string' &&
        card.trim() !== '' &&
        card.length <= MAX_CARD_LENGTH &&
        GROUPS.has(group as OfferGroup) &&
        VIEWS.has(view as OfferClick['view']) &&
        typeof best === 'boolean' &&
        (price === null ||
            (typeof price === 'number' && Number.isFinite(price)));
    return valid
        ? {
              shop: shop as ShopId,
              card: card.trim(),
              group: group as OfferGroup,
              view: view as OfferClick['view'],
              best,
              price: price as number | null
          }
        : null;
}

// POST /api/click {OfferClick} → 204, sent by the frontend (sendBeacon) when someone opens an offer. Each click is
// one `offer click` span, so the dashboard can break clicks down by shop, card, group and view, and count distinct
// `visitor.id`s per day. It's also logged, and given to `record` (without the visitor id) for the moderators'
// statistics (StatsStore).
// Anyone can post here, so the numbers can be inflated by hand; nothing else depends on them. A client over
// CLICK_BUCKETS gets a 429 and nothing is recorded (the frontend's sendBeacon ignores the answer).
export function clickHandler(
    visitors: VisitorIds,
    rate = new RateLimiter(CLICK_BUCKETS),
    record: (click: OfferClick) => void = () => {}
) {
    return async (req: Request, client: string): Promise<Response> => {
        const text = await readText(req, MAX_CLICK_BYTES);
        const click = text === null ? null : parseClick(text);
        if (!click) return new Response(null, { status: 400 });
        const taken = rate.take(client);
        if (!taken.ok) return tooManyRequests(taken.retryAfterMs);

        const attributes: Attributes = {
            'click.shop': click.shop,
            'click.card': click.card,
            'click.group': click.group,
            'click.view': click.view,
            'click.best': click.best,
            'visitor.id': visitors.id(client, req.headers.get('user-agent'))
        };
        if (click.price !== null) attributes['click.price'] = click.price;
        tracer
            .startSpan(
                'offer click',
                { kind: SpanKind.SERVER, attributes },
                requestContext(req)
            )
            .end();
        // `client` is the IP: the visitor id stands in for it (see "never log client IPs" in AGENTS.md)
        logger.info('click', attributes);
        try {
            record(click);
        } catch (error) {
            logger.warn('click not recorded', { error });
        }
        return new Response(null, { status: 204 });
    };
}
