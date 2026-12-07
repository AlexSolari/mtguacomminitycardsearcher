import { describe, expect, test } from 'bun:test';
import { fakeFetch, json, streamed } from './fake-fetch';

const fetches = fakeFetch();

describe('fakeFetch', () => {
    test('answers 404 until told otherwise', async () => {
        expect((await fetch('/api/anything')).status).toBe(404);
    });

    test('records each call, its JSON body parsed', async () => {
        fetches.respond(() => json({ ok: true }, 201));
        const signal = new AbortController().signal;
        const res = await fetch('/api/watches', {
            method: 'POST',
            body: JSON.stringify({ card: 'Opt' }),
            signal
        });
        expect(res.status).toBe(201);
        expect(await res.json()).toEqual({ ok: true });
        await fetch('/api/watches');
        expect(fetches.calls).toEqual([
            {
                url: '/api/watches',
                method: 'POST',
                body: { card: 'Opt' },
                signal
            },
            {
                url: '/api/watches',
                method: 'GET',
                body: undefined,
                signal: undefined
            }
        ]);
    });
});

describe('streamed', () => {
    test('sends what is written, until it ends', async () => {
        const s = streamed();
        s.write('a\n');
        s.write('b');
        s.end();
        s.write('ignored');
        s.end();
        expect(await s.response.text()).toBe('a\nb');
    });

    test('an abort breaks it, as it does a real fetch', async () => {
        const controller = new AbortController();
        const s = streamed(controller.signal);
        s.write('a');
        controller.abort();
        s.write('ignored');
        s.end();
        await expect(s.response.text()).rejects.toThrow('aborted');
    });

    test('an abort after the end changes nothing', async () => {
        const controller = new AbortController();
        const s = streamed(controller.signal);
        s.write('a');
        s.end();
        controller.abort();
        expect(await s.response.text()).toBe('a');
    });
});
