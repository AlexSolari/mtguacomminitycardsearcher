import { describe, expect, test } from 'bun:test';
import {
    CHAT_FEED_BUCKETS,
    chatFeedHandler
} from '@/server/lists/chat-feed-route';
import {
    MAX_CHAT_FEED_BYTES,
    type Accepted
} from '@/server/lists/chat-feed-ingest';
import { RateLimiter } from '@/server/http/rate-limiter';

const KEY = 'the-key';

function setup(
    outcome: Accepted = {
        result: 'accepted',
        counts: { added: 2 },
        channels: true
    }
) {
    const bodies: Record<string, unknown>[] = [];
    const handler = chatFeedHandler(
        {
            accept: (body) => {
                bodies.push(body);
                return outcome;
            }
        },
        KEY
    );
    const post = (
        body: BodyInit | null = JSON.stringify({ generatedAt: 1, lists: [] }),
        headers: Record<string, string> = {},
        client = '1.2.3.4'
    ) =>
        handler(
            new Request('http://localhost/api/chat-feed', {
                method: 'POST',
                body,
                headers: {
                    'content-type': 'application/json',
                    'x-api-key': KEY,
                    ...headers
                }
            }),
            client
        );
    return { bodies, post, handler };
}

describe('POST /api/chat-feed', () => {
    test('a snapshot with the key is taken: 202 with the counts', async () => {
        const { post, bodies } = setup();
        const res = await post();
        expect(res.status).toBe(202);
        expect(await res.json()).toEqual({
            counts: { added: 2 },
            channels: true
        });
        expect(bodies).toEqual([{ generatedAt: 1, lists: [] }]);
    });

    test.each<[string, Record<string, string>]>([
        ['a wrong key', { 'x-api-key': 'other' }],
        ['a key of another length', { 'x-api-key': 'x' }],
        ['no key', { 'x-api-key': '' }]
    ])('%s is a 404, and nothing is read', async (_, headers) => {
        const { post, bodies } = setup();
        expect((await post(undefined, headers)).status).toBe(404);
        expect(bodies).toEqual([]);
    });

    test('a request without the header at all is a 404', async () => {
        const { handler } = setup();
        const res = await handler(
            new Request('http://localhost/api/chat-feed', {
                method: 'POST',
                body: '{}',
                headers: { 'content-type': 'application/json' }
            }),
            'c'
        );
        expect(res.status).toBe(404);
    });

    test.each<[string, BodyInit, Record<string, string>]>([
        ['text', 'nope', {}],
        ['a list', '[]', {}],
        ['not sent as JSON', '{}', { 'content-type': 'text/plain' }]
    ])('a body that is %s is a 400', async (_, body, headers) => {
        const { post, bodies } = setup();
        expect((await post(body, headers)).status).toBe(400);
        expect(bodies).toEqual([]);
    });

    test('a body past the cap is refused: a 413 by its Content-Length, a 400 when it only shows in the bytes read', async () => {
        const { post, bodies } = setup();
        const big = JSON.stringify({ pad: 'x'.repeat(MAX_CHAT_FEED_BYTES) });
        expect(
            (await post(big, { 'content-length': String(big.length) })).status
        ).toBe(413);
        const chunked = new ReadableStream({
            start(c) {
                c.enqueue(new TextEncoder().encode(big));
                c.close();
            }
        });
        expect((await post(chunked, { 'content-length': '10' })).status).toBe(
            400
        );
        expect(bodies).toEqual([]);
    });

    test('what the ingest calls invalid is a 400', async () => {
        const { post } = setup({ result: 'invalid' });
        expect((await post()).status).toBe(400);
    });

    test('a snapshot dated in the future is a 400 that says so', async () => {
        const res = await setup({ result: 'future' }).post();
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'future-date' });
    });

    test('a stale snapshot is a 200, so the bot stops retrying it', async () => {
        const { post } = setup({ result: 'stale' });
        const res = await post();
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ignored: 'stale' });
    });

    test('a wipe is a 409 saying what the guard saw', async () => {
        const { post } = setup({
            result: 'refused',
            lost: 'offers',
            channel: 'mtg_tradepost',
            stored: 40,
            incoming: 3
        });
        const res = await post();
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({
            error: 'wipe-guard',
            lost: 'offers',
            channel: 'mtg_tradepost',
            stored: 40,
            incoming: 3
        });
    });

    test('a client past its limit gets a 429 with Retry-After, key or no key', async () => {
        const { post } = setup();
        const burst = CHAT_FEED_BUCKETS[0]!.capacity;
        for (let i = 0; i < burst; i++)
            expect(
                (await post(undefined, { 'x-api-key': 'guess' })).status
            ).toBe(404);
        const limited = await post();
        expect(limited.status).toBe(429);
        expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
        // another client is not held up
        expect((await post(undefined, {}, '5.6.7.8')).status).toBe(202);
    });

    test('takes a limiter of its own for tests', async () => {
        const handler = chatFeedHandler(
            { accept: () => ({ result: 'stale' }) },
            KEY,
            new RateLimiter([{ capacity: 1, refillMs: 60_000 }])
        );
        const send = () =>
            handler(
                new Request('http://localhost/api/chat-feed', {
                    method: 'POST',
                    body: '{}',
                    headers: {
                        'content-type': 'application/json',
                        'x-api-key': KEY
                    }
                }),
                'c'
            );
        expect((await send()).status).toBe(200);
        expect((await send()).status).toBe(429);
    });
});
