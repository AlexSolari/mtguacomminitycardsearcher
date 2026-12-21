import { describe, expect, test } from 'bun:test';
import { NbuRate, parseNbuRate, RETRY_MS } from '@/server/nbu/nbu-rate';
import { captureLogs } from '../capture-logs';
import { fakeApiClient } from '../fake-client';

const logs = captureLogs();

const answer = (rate: number, exchangedate: string) => [
    { r030: 840, txt: 'Долар США', rate, cc: 'USD', exchangedate }
];

// An NbuRate on a fake clock, its requests answered in turn by `answers` (an Error is thrown).
function setup(...answers: unknown[]) {
    const urls: string[] = [];
    let at = Date.parse('2026-12-21T10:00:00Z'); // 12:00 in Kyiv
    const client = fakeApiClient('https://bank.gov.ua', {
        fetchJson: async (url) => {
            urls.push(url);
            const next = answers.shift();
            if (next instanceof Error) throw next;
            return next;
        }
    });
    const nbu = new NbuRate(client, () => at);
    return {
        nbu,
        urls,
        advance: (ms: number) => {
            at += ms;
        },
        setTime: (iso: string) => {
            at = Date.parse(iso);
        }
    };
}

describe('NbuRate', () => {
    test("asks the NBU for the Kyiv day's dollar rate, once a day", async () => {
        const { nbu, urls, advance } = setup(answer(41.6215, '21.12.2026'));
        expect(await nbu.usd()).toEqual({ rate: 41.6215, date: '2026-12-21' });
        advance(9 * 3_600_000); // 21:00 Kyiv, the same day
        expect(await nbu.usd()).toEqual({ rate: 41.6215, date: '2026-12-21' });
        expect(urls).toEqual([
            'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&date=20261221&json='
        ]);
    });

    test("asks again once it's the next day in Kyiv, not in UTC", async () => {
        const { nbu, urls, setTime } = setup(
            answer(41.62, '21.12.2026'),
            answer(41.7, '22.12.2026')
        );
        await nbu.usd();
        setTime('2026-12-21T21:59:00Z'); // 23:59 in Kyiv
        await nbu.usd();
        expect(urls).toHaveLength(1);
        setTime('2026-12-21T22:01:00Z'); // 00:01 on the 22nd in Kyiv, still the 21st in UTC
        expect(await nbu.usd()).toEqual({ rate: 41.7, date: '2026-12-22' });
        expect(urls[1]).toContain('date=20261222');
    });

    test('concurrent callers share one request', async () => {
        const { nbu, urls } = setup(answer(41.62, '21.12.2026'));
        const [a, b] = await Promise.all([nbu.usd(), nbu.usd()]);
        expect(a).toEqual(b);
        expect(urls).toHaveLength(1);
    });

    test("a failure keeps yesterday's rate, logs it, and isn't retried for a while", async () => {
        const { nbu, urls, setTime, advance } = setup(
            answer(41.62, '21.12.2026'),
            new Error('HTTP 503'),
            answer(41.7, '22.12.2026')
        );
        await nbu.usd();
        setTime('2026-12-22T08:00:00Z');
        expect(await nbu.usd()).toEqual({ rate: 41.62, date: '2026-12-21' });
        expect(logs[0]).toMatchObject({
            message: 'nbu rate unavailable',
            last: '2026-12-21'
        });

        advance(RETRY_MS - 1);
        expect(await nbu.usd()).toEqual({ rate: 41.62, date: '2026-12-21' });
        expect(urls).toHaveLength(2);

        advance(1);
        expect(await nbu.usd()).toEqual({ rate: 41.7, date: '2026-12-22' });
        expect(urls).toHaveLength(3);
    });

    test("goes by the real clock when given none: today's answer is kept", async () => {
        let requests = 0;
        const nbu = new NbuRate(
            fakeApiClient('https://bank.gov.ua', {
                fetchJson: async () => (requests++, answer(41.62, '21.12.2026'))
            })
        );
        await nbu.usd();
        await nbu.usd();
        expect(requests).toBe(1);
        // and makes a client of its own when given none (asked nothing here)
        expect(new NbuRate()).toBeInstanceOf(NbuRate);
    });

    test('null until a request has succeeded', async () => {
        const { nbu } = setup(new Error('timeout'));
        expect(await nbu.usd()).toBeNull();
    });
});

describe('parseNbuRate', () => {
    test("takes the dollar's row, with its date as YYYY-MM-DD", () => {
        expect(
            parseNbuRate([
                { cc: 'EUR', rate: 45, exchangedate: '21.12.2026' },
                ...answer(41.6215, '21.12.2026')
            ])
        ).toEqual({ rate: 41.6215, date: '2026-12-21' });
    });

    test('refuses anything else', () => {
        for (const json of [
            [],
            {},
            null,
            '<html>',
            answer(0, '21.12.2026'),
            answer(Number.NaN, '21.12.2026'),
            [{ cc: 'USD', rate: '41.6', exchangedate: '21.12.2026' }],
            answer(41.6, '2026-12-21')
        ])
            expect(() => parseNbuRate(json)).toThrow('unexpected NBU answer');
    });
});
