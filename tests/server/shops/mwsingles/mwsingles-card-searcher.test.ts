import { describe, expect, test } from 'bun:test';
import { HttpError, ShopClient } from '@/server/outbound/shop-client';
import {
    MAX_BATCH,
    MwsinglesCardSearcher,
    openSession
} from '@/server/shops/mwsingles/mwsingles-card-searcher';
import type {
    MwsinglesLine,
    MwsinglesReview
} from '@/server/shops/mwsingles/mwsingles-parser';
import { fixture } from '../fake-client';
import { captureLogs } from '../../capture-logs';

const logs = captureLogs();
const base = 'https://mwsingles.com';

type Session = { json: unknown; cookies: string[] };

// A client whose session request gets the next of `sessions` (the last one repeats), and whose decklist checks are
// answered by `answer` (the names asked for). `reviews` records each check's names and headers.
function fakeShop(
    answer: (names: string[]) => MwsinglesReview | Error,
    sessions: Session[] = [
        {
            json: { csrf_token: 'token-1' },
            cookies: ['mwshop_session=s1; HttpOnly; Max-Age=2592000; Path=/']
        }
    ]
) {
    const real = new ShopClient(base);
    let opened = 0;
    const reviews: {
        names: string[];
        headers: Record<string, string>;
        init: RequestInit;
    }[] = [];
    const client = {
        baseUrl: base,
        url: real.url.bind(real),
        fetchJsonWithHeaders: async (url: string) => {
            expect(url).toBe(`${base}/api/session`);
            const session = sessions[Math.min(opened++, sessions.length - 1)]!;
            const headers = new Headers();
            for (const c of session.cookies) headers.append('Set-Cookie', c);
            return { json: session.json, headers };
        },
        fetchJson: async (url: string, init: RequestInit) => {
            expect(url).toBe(`${base}/api/list/review`);
            const { game, text } = JSON.parse(init.body as string);
            expect(game).toBe('mtg');
            const names = (text as string)
                .split('\n')
                .map((l) => l.replace(/^1 /, ''));
            reviews.push({
                names,
                headers: init.headers as Record<string, string>,
                init
            });
            const result = answer(names);
            if (result instanceof Error) throw result;
            return result;
        }
    } as unknown as ShopClient;
    return { client, reviews, sessions: () => opened };
}

// What the shop answers for names it has (one line per name, each echoing it), from `stock`.
const lines =
    (stock: Record<string, MwsinglesLine['candidates']>) =>
    (names: string[]): MwsinglesReview => ({
        lines: names.map((name, i) => ({
            line_number: i + 1,
            name,
            candidates: stock[name] ?? []
        }))
    });

const card = (name: string, printing = 'p1') => ({
    name,
    image_url: null,
    variants: [
        {
            card_id: 'c1',
            printing_id: printing,
            name,
            set_name: 'Foundations',
            collector_number: '1',
            language: 'en',
            finish: 'nonfoil',
            condition: 'NM',
            image_url: null,
            price_minor: 2000,
            available: 1
        }
    ]
});

const csrfExpired = () =>
    new HttpError(403, {
        body: '{"detail":{"code":"csrf_expired","message":"Сеанс змінився. Онови сторінку та повтори дію."}}'
    });

describe('MwsinglesCardSearcher', () => {
    test('checks the names as one list, with the session cookie and token, and gives each card its own line', async () => {
        const { lines: saved } = JSON.parse(
            await fixture('mwsingles-review.json')
        ) as MwsinglesReview;
        const { client, reviews } = fakeShop((names) => ({
            lines: names.map(
                (name) => saved!.find((l) => l.name === name) ?? { name }
            )
        }));
        const shop = new MwsinglesCardSearcher(client);
        const [counterspell, helix, lotus] = await Promise.all([
            shop.search('Counterspell'),
            shop.search('Lightning Helix'),
            shop.search('Black Lotus')
        ]);
        expect(reviews).toHaveLength(1);
        expect(reviews[0]!.names).toEqual([
            'Counterspell',
            'Lightning Helix',
            'Black Lotus'
        ]);
        expect(reviews[0]!.headers).toEqual({
            'Content-Type': 'application/json',
            Cookie: 'mwshop_session=s1',
            'X-CSRF-Token': 'token-1'
        });
        expect(reviews[0]!.init.signal).toBeInstanceOf(AbortSignal);
        expect(counterspell!.length).toBeGreaterThan(0);
        await expect(
            counterspell!.every((r) => r.name.startsWith('Counterspell'))
        ).toBe(true);
        expect(helix!.every((r) => r.name.startsWith('Lightning Helix'))).toBe(
            true
        );
        expect(lotus).toEqual([]);
        expect(logs).toEqual([]);
    });

    test('opens the session once and keeps it for the next checks', async () => {
        const { client, reviews, sessions } = fakeShop(lines({}));
        const shop = new MwsinglesCardSearcher(client);
        await shop.search('Opt');
        await shop.search('Daze');
        expect(reviews).toHaveLength(2);
        expect(sessions()).toBe(1);
    });

    test('looks a card up by its full name', async () => {
        const egon = 'Egon, God of Death // Throne of Death';
        const { client, reviews } = fakeShop(lines({ [egon]: [card(egon)] }));
        const results = await new MwsinglesCardSearcher(client).search(
            'Egon, God of Death',
            undefined,
            egon
        );
        expect(reviews[0]!.names).toEqual([egon]);
        expect(results.map((r) => r.name)).toEqual([
            `${egon} — Foundations #1`
        ]);
    });

    test('a card searched twice at once is asked for once', async () => {
        const { client, reviews } = fakeShop(lines({ Opt: [card('Opt')] }));
        const shop = new MwsinglesCardSearcher(client);
        const [a, b] = await Promise.all([
            shop.search('Opt'),
            shop.search('Opt')
        ]);
        expect(reviews[0]!.names).toEqual(['Opt']);
        expect(a).toHaveLength(1);
        expect(b).toEqual(a);
        expect(logs).toEqual([]);
    });

    test('a line break in a name stays on its line', async () => {
        const { client, reviews } = fakeShop((names) => ({
            lines: names.map((name) => ({ name }))
        }));
        await new MwsinglesCardSearcher(client).search('Sol\nRing');
        expect(reviews[0]!.names).toEqual(['Sol Ring']);
    });

    test('an expired session is opened again and the check retried once', async () => {
        let calls = 0;
        const { client, reviews, sessions } = fakeShop(
            (names) =>
                calls++ === 0
                    ? csrfExpired()
                    : lines({ Opt: [card('Opt')] })(names),
            [
                { json: { csrf_token: 'old' }, cookies: ['mwshop_session=a'] },
                { json: { csrf_token: 'new' }, cookies: ['mwshop_session=b'] }
            ]
        );
        const results = await new MwsinglesCardSearcher(client).search('Opt');
        expect(results).toHaveLength(1);
        expect(sessions()).toBe(2);
        expect(reviews.map((r) => r.headers['X-CSRF-Token'])).toEqual([
            'old',
            'new'
        ]);
        expect(reviews[1]!.headers.Cookie).toBe('mwshop_session=b');
        expect(logs).toMatchObject([
            {
                level: 'info',
                message: 'shop session expired, opening a new one',
                shop: 'mwsingles'
            }
        ]);
    });

    test('a session refused twice fails the search', async () => {
        const { client, reviews } = fakeShop(() => csrfExpired());
        await expect(
            new MwsinglesCardSearcher(client).search('Opt')
        ).rejects.toMatchObject({ status: 403 });
        expect(reviews).toHaveLength(2);
    });

    // a block, not an expired session: retrying would only spend the budget
    test('another 403 is not retried', async () => {
        const { client, reviews, sessions } = fakeShop(
            () => new HttpError(403, { body: '<html>blocked</html>' })
        );
        await expect(
            new MwsinglesCardSearcher(client).search('Opt')
        ).rejects.toMatchObject({ status: 403 });
        expect(reviews).toHaveLength(1);
        expect(sessions()).toBe(1);
    });

    test('a card the answer has no line for fails on its own', async () => {
        const { client } = fakeShop(() => ({
            lines: [{ name: 'Opt', candidates: [card('Opt')] }]
        }));
        const shop = new MwsinglesCardSearcher(client);
        const [opt, daze] = await Promise.allSettled([
            shop.search('Opt'),
            shop.search('Daze')
        ]);
        expect(opt.status).toBe('fulfilled');
        expect(daze).toMatchObject({
            status: 'rejected',
            reason: { message: 'no answer for this card' }
        });
    });

    test('stays at 120 requests a minute, 100 cards a check', () => {
        const { client } = new MwsinglesCardSearcher() as unknown as {
            client: { baseUrl: string; intervalMs: number };
        };
        expect(client.baseUrl).toBe(base);
        expect(client.intervalMs).toBe(500);
        expect(MAX_BATCH).toBe(100);
    });
});

describe('openSession', () => {
    test('keeps every cookie, without its attributes, and the token', async () => {
        const { client } = fakeShop(lines({}), [
            {
                json: { csrf_token: 't' },
                cookies: ['a=1; HttpOnly; Path=/', 'b=2; Secure']
            }
        ]);
        expect(await openSession(client)).toEqual({
            cookie: 'a=1; b=2',
            csrf: 't'
        });
    });

    test('a session without a cookie or a token is an error', async () => {
        for (const session of [
            { json: { csrf_token: 't' }, cookies: [] },
            { json: { csrf_token: '' }, cookies: ['a=1'] },
            { json: null, cookies: ['a=1'] }
        ]) {
            const { client } = fakeShop(lines({}), [session]);
            await expect(openSession(client)).rejects.toThrow('no session');
        }
    });
});
