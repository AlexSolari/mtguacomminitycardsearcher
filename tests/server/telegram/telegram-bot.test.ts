// Against a local stand-in for Telegram's Bot API, never the real one.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
    escapeHtml,
    isQuietHour,
    TelegramBot
} from '@/server/telegram/telegram-bot';
import { ShopClient } from '@/server/outbound/shop-client';

const TOKEN = '123456:secret-token';

const sent: { path: string; body: Record<string, unknown> }[] = [];
// what getMe answers as `result`
let me: unknown = { username: 'cards_bot' };
const server = Bun.serve({
    port: 0,
    async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path.endsWith('/getMe'))
            return Response.json({ ok: true, result: me });
        sent.push({
            path,
            body: (await req.json()) as Record<string, unknown>
        });
        return Response.json({ ok: true, result: { message_id: 1 } });
    }
});
afterAll(() => server.stop(true));
beforeEach(() => {
    sent.length = 0;
    me = { username: 'cards_bot' };
});

// 2025-06-01 12:00 and 23:30 in Kyiv (UTC+3)
const NOON = Date.UTC(2025, 5, 1, 9, 0);
const LATE = Date.UTC(2025, 5, 1, 20, 30);

const bot = (now = NOON) =>
    new TelegramBot(
        TOKEN,
        new ShopClient(`http://localhost:${server.port}`, {
            intervalMs: 1,
            secret: TOKEN
        }),
        () => now
    );

test('quiet hours are 23:00 to 07:59 in Kyiv', () => {
    expect(isQuietHour(NOON)).toBe(false);
    expect(isQuietHour(LATE)).toBe(true);
    expect(isQuietHour(Date.UTC(2025, 5, 1, 4, 59))).toBe(true); // 07:59
    expect(isQuietHour(Date.UTC(2025, 5, 1, 5, 0))).toBe(false); // 08:00
});

test('escapeHtml escapes what would break the message or an href', () => {
    expect(escapeHtml(`<b> & "x"`)).toBe('&lt;b&gt; &amp; &quot;x&quot;');
});

describe('sendMessage', () => {
    test('sends HTML with the link as a button, silent at night', async () => {
        await bot(LATE).sendMessage(1, '<b>hi</b>', {
            text: 'Open',
            url: 'https://cards.example/'
        });
        expect(sent).toEqual([
            {
                path: `/bot${TOKEN}/sendMessage`,
                body: {
                    chat_id: 1,
                    text: '<b>hi</b>',
                    parse_mode: 'HTML',
                    link_preview_options: { is_disabled: true },
                    disable_notification: true,
                    reply_markup: {
                        inline_keyboard: [
                            [{ text: 'Open', url: 'https://cards.example/' }]
                        ]
                    }
                }
            }
        ]);
    });

    test('a link Telegram would refuse as a button (localhost) goes in the text', async () => {
        await bot().sendMessage(1, 'hi', {
            text: 'Open',
            url: 'http://localhost:3000/'
        });
        expect(sent[0]!.body.text).toBe('hi\n\nhttp://localhost:3000/');
        expect(sent[0]!.body.reply_markup).toBeUndefined();
        expect(sent[0]!.body.disable_notification).toBe(false);
    });
});

describe('username', () => {
    test("is getMe's username", async () => {
        expect(await bot().username()).toBe('cards_bot');
    });

    test('rejects when getMe gives none', async () => {
        me = {};
        await expect(bot().username()).rejects.toThrow(
            'getMe gave no username'
        );
    });
});

test("by default the quiet hours go by the server's clock", async () => {
    const client = new ShopClient(`http://localhost:${server.port}`, {
        intervalMs: 1,
        secret: TOKEN
    });
    await new TelegramBot(TOKEN, client).sendMessage(1, 'hi', {
        text: 'Open',
        url: 'https://cards.example/'
    });
    expect(sent[0]!.body.disable_notification).toBe(isQuietHour(Date.now()));
});

test('by default it writes through its own client to Telegram', () => {
    // nothing is sent: building it is what's checked
    expect(new TelegramBot(TOKEN)).toBeInstanceOf(TelegramBot);
});
