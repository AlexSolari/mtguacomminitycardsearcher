import type { CardResult } from '@/shared/search-result';
import { SHOP_INFO } from '@/shared/shops';
import { OFFERS, plural } from '@/shared/i18n';
import { isQuietHour, TELEGRAM_API } from '@/server/lists/admin-notifier';
import { ShopClient } from '@/server/outbound/shop-client';
import { logger } from '@/server/observability/logger';

// Tells a user, in Telegram, which of their watched cards turned up. The message comes from the sign-in bot
// (TELEGRAM_BOT_TOKEN), which can only write to someone who has pressed Start in it; until then it fails with a 403.
//
//   🔔 З’явилися в наявності
//
//   Sol Ring
//   • PayToWin: 45 ₴ · foil · NM
//   • Гравці: @trader
//   • і ще 3 пропозиції
//
//   [Відкрити пошук] → <site>/?q=Sol+Ring

// A card's offers one message links; the rest are counted. Telegram's limit is 4096 characters.
export const MAX_OFFERS_PER_CARD = 5;

export type FoundCard = { card: string; offers: CardResult[] };

const escapeHtml = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function offerLine(offer: CardResult): string {
    const shop = escapeHtml(SHOP_INFO[offer.shop].label);
    const what = offer.seller
        ? `@${escapeHtml(offer.seller.username)}`
        : [
              offer.price !== null &&
                  `${offer.fromPrice ? 'від ' : ''}${offer.price} ₴`,
              offer.foil && 'foil',
              offer.condition,
              offer.language
          ]
              .filter(Boolean)
              .map((part) => escapeHtml(String(part)))
              .join(' · ');
    return `• <a href="${escapeHtml(offer.url)}">${shop}</a>: ${what}`;
}

export function foundMessage(found: FoundCard[]): string {
    const cards = found.map(({ card, offers }) => {
        const shown = offers.slice(0, MAX_OFFERS_PER_CARD).map(offerLine);
        const more = offers.length - shown.length;
        if (more > 0) shown.push(`• і ще ${plural(more, OFFERS)}`);
        return [`<b>${escapeHtml(card)}</b>`, ...shown].join('\n');
    });
    return ['🔔 <b>З’явилися в наявності</b>', ...cards].join('\n\n');
}

// The site's search for these cards, in its query-string format (src/lib/search-url.ts).
export function searchLink(origin: string, cards: string[]): string {
    const params = new URLSearchParams();
    for (const card of cards) params.append('q', card);
    return new URL(`/?${params}`, origin).href;
}

export class WatchNotifier {
    constructor(
        private readonly botToken: string,
        private readonly origin: string,
        private readonly client = new ShopClient(TELEGRAM_API, {
            // Telegram allows a bot about 30 messages a second (ADR 0008)
            intervalMs: 100,
            timeoutMs: 10_000,
            secret: botToken
        }),
        private readonly now = () => Date.now()
    ) {}

    private username: Promise<string | null> | undefined;

    // The bot's @username, for the page's link to it (users press Start there): Telegram's getMe, asked once. null
    // when that fails, and asked again next time.
    botUsername(): Promise<string | null> {
        this.username ??= this.client
            .fetchJson<{ result?: { username?: unknown } }>(
                this.client.url(`/bot${this.botToken}/getMe`)
            )
            .then(({ result }) => {
                if (typeof result?.username !== 'string')
                    throw new Error('getMe gave no username');
                return result.username;
            })
            .catch((error) => {
                logger.warn('bot username lookup failed', { error });
                this.username = undefined;
                return null;
            });
        return this.username;
    }

    // Sends one message about every card found for the user; rejects when Telegram refuses it.
    send(chatId: number, found: FoundCard[]): Promise<void> {
        return this.message(
            chatId,
            foundMessage(found),
            'Відкрити пошук',
            searchLink(
                this.origin,
                found.map((f) => f.card)
            )
        );
    }

    // A message from /watches, so a user knows the bot can reach them; rejects (a 403) until they press Start.
    sendTest(chatId: number): Promise<void> {
        return this.message(
            chatId,
            TEST_MESSAGE,
            'Мої картки',
            watchesPage(this.origin)
        );
    }

    private async message(
        chatId: number,
        text: string,
        buttonText: string,
        link: string
    ) {
        // Telegram rejects a button that links to localhost, so in dev the link goes in the text (ADR 0008)
        const button = link.startsWith('https://');
        await this.client.fetchJson(
            this.client.url(`/bot${this.botToken}/sendMessage`),
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    chat_id: chatId,
                    text: button ? text : `${text}\n\n${link}`,
                    parse_mode: 'HTML',
                    link_preview_options: { is_disabled: true },
                    disable_notification: isQuietHour(this.now()),
                    ...(button && {
                        reply_markup: {
                            inline_keyboard: [[{ text: buttonText, url: link }]]
                        }
                    })
                })
            }
        );
    }
}

export const TEST_MESSAGE =
    '✅ Сповіщення працюють. Коли картка, за якою ви стежите, з’явиться в наявності, ми напишемо сюди.';
const watchesPage = (origin: string) => new URL('/watches', origin).href;
