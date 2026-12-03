// A local stand-in for Telegram's Bot API, never the real one, shared by the tests that send through
// TelegramBot. Call fakeTelegram() once at the top of a test file: it stops the server after the file's tests and
// resets what it recorded before each.
import { afterAll, beforeEach } from 'bun:test';
import { ShopClient } from '@/server/outbound/shop-client';
import { TelegramBot } from '@/server/telegram/telegram-bot';

export const TOKEN = '123456:secret-token';
// this chat hasn't pressed Start in the bot, so Telegram refuses to write to it
export const BLOCKED = 2;

// 2025-06-01 12:00 and 23:30 in Kyiv (UTC+3)
export const NOON = Date.UTC(2025, 5, 1, 9, 0);
export const LATE = Date.UTC(2025, 5, 1, 20, 30);

export function fakeTelegram() {
    const sent: { path: string; body: Record<string, unknown> }[] = [];
    // what getMe answers as `result` (null: an error), how long it takes, and how often it was asked
    const getMe = {
        result: null as unknown,
        delayMs: 0,
        calls: 0
    };
    const reset = () => {
        sent.length = 0;
        getMe.result = { username: 'cards_bot' };
        getMe.delayMs = 0;
        getMe.calls = 0;
    };
    reset();
    const server = Bun.serve({
        port: 0,
        async fetch(req) {
            const path = new URL(req.url).pathname;
            if (path.endsWith('/getMe')) {
                getMe.calls++;
                if (getMe.delayMs) await Bun.sleep(getMe.delayMs);
                return getMe.result === null
                    ? Response.json({ ok: false }, { status: 500 })
                    : Response.json({ ok: true, result: getMe.result });
            }
            const body = (await req.json()) as Record<string, unknown>;
            sent.push({ path, body });
            if (body.chat_id === BLOCKED)
                return Response.json(
                    {
                        ok: false,
                        error_code: 403,
                        description:
                            "Forbidden: bot can't initiate conversation with a user"
                    },
                    { status: 403 }
                );
            return Response.json({ ok: true, result: { message_id: 1 } });
        }
    });
    afterAll(() => server.stop(true));
    beforeEach(reset);

    // The client a bot writes through: our token is masked in errors, as in production.
    const client = () =>
        new ShopClient(`http://localhost:${server.port}`, {
            intervalMs: 1,
            secret: TOKEN
        });
    // A bot on the fake, with the clock fixed at `now` (or running, if it's a function).
    const bot = (now: number | (() => number) = NOON) =>
        new TelegramBot(
            TOKEN,
            client(),
            typeof now === 'number' ? () => now : now
        );
    return { sent, getMe, client, bot };
}
