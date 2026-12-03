import { kyivHour } from '@/server/time/kyiv-time';
import { ShopClient } from '@/server/outbound/shop-client';

// The site's bot, which writes to moderators (new lists to review) and to card watchers (cards in stock). Its API
// token (@BotFather → the bot → API Token) is TELEGRAM_BOT_TOKEN; it's not the Login Widget's client secret. A bot
// can only write to someone who has pressed Start in it; until then sendMessage fails with a 403.

export const TELEGRAM_API = 'https://api.telegram.org';

// Kyiv hours when messages arrive without a sound: 23:00…07:59.
const QUIET = { from: 23, to: 8 };
export function isQuietHour(at: number): boolean {
    const hour = kyivHour(at);
    return hour >= QUIET.from || hour < QUIET.to;
}

// For text in a message with parse_mode HTML, and for an href="…" in it: a quote would end the attribute, and
// Telegram would refuse the whole message.
export const escapeHtml = (text: string) =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

export type Button = { text: string; url: string };

export class TelegramBot {
    constructor(
        private readonly token: string,
        // one client for every message the bot sends, so they share one queue
        private readonly client = new ShopClient(TELEGRAM_API, {
            // Telegram allows a bot about 30 messages a second (ADR 0008)
            intervalMs: 100,
            timeoutMs: 10_000,
            secret: token
        }),
        private readonly now = () => Date.now()
    ) {}

    // Sends `text` (HTML) to `chatId`, silent at night; rejects when Telegram refuses it.
    async sendMessage(chatId: number, text: string, button: Button) {
        // Telegram rejects a button that links to localhost, so in dev the link goes in the text (ADR 0008)
        const asButton = button.url.startsWith('https://');
        await this.client.fetchJson(
            this.client.url(`/bot${this.token}/sendMessage`),
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    chat_id: chatId,
                    text: asButton ? text : `${text}\n\n${button.url}`,
                    parse_mode: 'HTML',
                    link_preview_options: { is_disabled: true },
                    disable_notification: isQuietHour(this.now()),
                    ...(asButton && {
                        reply_markup: { inline_keyboard: [[button]] }
                    })
                })
            }
        );
    }

    // The bot's @username (Telegram's getMe); rejects when Telegram doesn't give one.
    async username(): Promise<string> {
        const { result } = await this.client.fetchJson<{
            result?: { username?: unknown };
        }>(this.client.url(`/bot${this.token}/getMe`));
        if (typeof result?.username !== 'string')
            throw new Error('getMe gave no username');
        return result.username;
    }
}
