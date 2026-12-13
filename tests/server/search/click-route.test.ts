import { describe, expect, test } from 'bun:test';
import { SpanKind } from '@opentelemetry/api';
import type { OfferClick } from '@/shared/search-result';
import {
    clickHandler,
    MAX_CLICK_BYTES,
    parseClick
} from '@/server/search/click-route';
import { RateLimiter } from '@/server/http/rate-limiter';
import { VisitorIds } from '@/server/observability/visitor-id';
import { captureLogs } from '../capture-logs';
import { captureSpans } from '../capture-spans';

const spans = captureSpans();
const logs = captureLogs();

const CLICK: OfferClick = {
    shop: 'carton',
    card: 'Sol Ring',
    group: 'exact',
    view: 'grid',
    best: true,
    price: 120
};

const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request('http://localhost/api/click', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'user-agent': 'Firefox', ...headers }
    });

// a fixed salt, so the expected visitor id can be computed
const visitors = () => new VisitorIds(undefined, () => 'salt');

describe('clickHandler', () => {
    test('records the click as a span and answers 204', async () => {
        const res = await clickHandler(visitors())(post(CLICK), '1.2.3.4');
        expect(res.status).toBe(204);
        expect(spans()).toMatchObject([
            {
                name: 'offer click',
                kind: SpanKind.SERVER,
                attributes: {
                    'click.shop': 'carton',
                    'click.card': 'Sol Ring',
                    'click.group': 'exact',
                    'click.view': 'grid',
                    'click.best': true,
                    'click.price': 120,
                    'visitor.id': visitors().id('1.2.3.4', 'Firefox')
                }
            }
        ]);
    });

    test('logs the click by visitor id, never by IP', async () => {
        await clickHandler(visitors())(post(CLICK), '1.2.3.4');
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({
            message: 'click',
            'click.card': 'Sol Ring',
            'visitor.id': visitors().id('1.2.3.4', 'Firefox')
        });
        expect(JSON.stringify(logs[0])).not.toContain('1.2.3.4');
    });

    test('a manual check has no price, so none is recorded', async () => {
        await clickHandler(visitors())(
            post({ ...CLICK, group: 'manual', best: false, price: null }),
            '1.2.3.4'
        );
        expect(spans()[0]!.attributes).not.toHaveProperty('click.price');
    });

    test("a trader's offer is recorded as one, without the seller", async () => {
        const res = await clickHandler(visitors())(
            post({
                ...CLICK,
                shop: 'traders',
                group: 'traders',
                best: false,
                price: null
            }),
            '1.2.3.4'
        );
        expect(res.status).toBe(204);
        expect(spans()[0]!.attributes).toMatchObject({
            'click.shop': 'traders',
            'click.group': 'traders'
        });
    });

    test('a click in the order plan is recorded with its view', async () => {
        const res = await clickHandler(visitors())(
            post({ ...CLICK, view: 'plan', best: false }),
            '1.2.3.4'
        );
        expect(res.status).toBe(204);
        expect(spans()[0]!.attributes).toMatchObject({ 'click.view': 'plan' });
    });

    test('a bad click is a 400 and records nothing', async () => {
        const handle = clickHandler(visitors());
        for (const body of [
            'not json',
            'null',
            '"a string"',
            { ...CLICK, shop: 'amazon' },
            { ...CLICK, shop: 'toString' }, // inherited, not a shop
            { ...CLICK, card: '   ' },
            { ...CLICK, card: 'x'.repeat(201) },
            { ...CLICK, group: 'sidebar' },
            { ...CLICK, view: 'list' },
            { ...CLICK, best: 'yes' },
            { ...CLICK, price: '120' },
            { ...CLICK, price: undefined }
        ]) {
            const res = await handle(post(body), '1.2.3.4');
            expect(res.status, JSON.stringify(body)).toBe(400);
        }
        expect(spans()).toHaveLength(0);
    });

    test('an oversized body is refused, by its length header or its actual size', async () => {
        const handle = clickHandler(visitors());
        const big = JSON.stringify({
            ...CLICK,
            pad: 'x'.repeat(MAX_CLICK_BYTES)
        });
        expect((await handle(post(big), '1.2.3.4')).status).toBe(400);
        // the header says small, the body isn't
        const lying = post(big);
        lying.headers.set('content-length', '10');
        expect((await handle(lying, '1.2.3.4')).status).toBe(400);
        // chunked: no length header at all
        const chunked = new Request('http://localhost/api/click', {
            method: 'POST',
            body: new Blob([big]).stream()
        });
        expect(chunked.headers.get('content-length')).toBeNull();
        expect((await handle(chunked, '1.2.3.4')).status).toBe(400);
        expect(spans()).toHaveLength(0);
    });

    test('gives the click to the recorder, without the visitor id', async () => {
        const recorded: OfferClick[] = [];
        await clickHandler(visitors(), undefined, (c) => recorded.push(c))(
            post(CLICK),
            '1.2.3.4'
        );
        expect(recorded).toEqual([CLICK]);
    });

    test('a recorder that fails is logged, and the click still answers 204', async () => {
        const res = await clickHandler(visitors(), undefined, () => {
            throw new Error('disk full');
        })(post(CLICK), '1.2.3.4');
        expect(res.status).toBe(204);
        expect(logs).toContainEqual(
            expect.objectContaining({
                level: 'warn',
                message: 'click not recorded'
            })
        );
    });

    test('a client over its rate gets a 429 and records nothing more', async () => {
        const recorded: OfferClick[] = [];
        const handle = clickHandler(
            visitors(),
            new RateLimiter([{ capacity: 2, refillMs: 60_000 }]),
            (c) => recorded.push(c)
        );
        expect((await handle(post(CLICK), '1.2.3.4')).status).toBe(204);
        expect((await handle(post(CLICK), '1.2.3.4')).status).toBe(204);
        const refused = await handle(post(CLICK), '1.2.3.4');
        expect(refused.status).toBe(429);
        expect(refused.headers.get('Retry-After')).toBe('30');
        expect(spans()).toHaveLength(2);
        expect(recorded).toHaveLength(2);
        // a bad click is refused before it costs a token
        expect((await handle(post('nope'), '5.6.7.8')).status).toBe(400);
        expect((await handle(post(CLICK), '5.6.7.8')).status).toBe(204);
    });

    test('a body that cannot be read is a 400', async () => {
        const req = post(CLICK);
        await req.text(); // already consumed: reading it again rejects
        expect((await clickHandler(visitors())(req, '1.2.3.4')).status).toBe(
            400
        );
    });
});

describe('parseClick', () => {
    test('trims the card name', () => {
        expect(
            parseClick(JSON.stringify({ ...CLICK, card: '  Sol Ring ' }))
        ).toEqual(CLICK);
    });
});
