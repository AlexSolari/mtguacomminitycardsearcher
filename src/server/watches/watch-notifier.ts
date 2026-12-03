import type { CardResult } from '@/shared/search-result';
import { SHOP_INFO } from '@/shared/shops';
import { CARDS, OFFERS, plural } from '@/shared/i18n';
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

// A card's offers one message links; the rest are counted.
export const MAX_OFFERS_PER_CARD = 5;

// Telegram refuses a message over 4096 characters, and a refused message is tried again at every check, so it would
// never arrive. The cards that fit in this are listed and the rest counted ("і ще 3 карти"); the button searches them
// all. Counted on the HTML, longer than the text Telegram counts, with room for the count and dev's link in the text.
export const MAX_MESSAGE_LENGTH = 3500;

export type FoundCard = { card: string; offers: CardResult[] };

const escapeHtml = (text: string) =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        // for href="…": a quote would end the attribute, and Telegram would refuse the whole message
        .replace(/"/g, '&quot;');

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
    const blocks = ['🔔 <b>З’явилися в наявності</b>'];
    let length = blocks[0]!.length;
    // the first card always goes in: one card's offers are capped, so it fits
    for (const card of cards) {
        if (blocks.length > 1 && length + 2 + card.length > MAX_MESSAGE_LENGTH)
            break;
        blocks.push(card);
        length += 2 + card.length;
    }
    const more = cards.length - (blocks.length - 1);
    if (more > 0) blocks.push(`<b>і ще ${plural(more, CARDS)}</b>`);
    return blocks.join('\n\n');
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
        private readonly now = () => Date.now(),
        private readonly usernameWaitMs = USERNAME_WAIT_MS
    ) {}

    private username: Promise<string | null> | undefined;
    // when a failed getMe may be asked again
    private retryAt = 0;

    // The bot's @username, for the page's link to it (users press Start there): Telegram's getMe, asked once. null
    // when that fails, and asked again after USERNAME_RETRY_MS. /watches waits for it, so a caller gets null after
    // USERNAME_WAIT_MS rather than wait out a slow Telegram; the lookup goes on, for the next caller.
    async botUsername(): Promise<string | null> {
        if (!this.username || this.now() >= this.retryAt)
            this.username = this.lookUpUsername();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), this.usernameWaitMs);
        });
        try {
            return await Promise.race([this.username, late]);
        } finally {
            clearTimeout(timer);
        }
    }

    private lookUpUsername(): Promise<string | null> {
        this.retryAt = Infinity;
        return this.client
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
                this.retryAt = this.now() + USERNAME_RETRY_MS;
                return null;
            });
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

export const USERNAME_WAIT_MS = 2_000;
export const USERNAME_RETRY_MS = 5 * 60_000;

export const TEST_MESSAGE =
    '✅ Сповіщення працюють. Коли картка, за якою ви стежите, з’явиться в наявності, ми напишемо сюди.';
const watchesPage = (origin: string) => new URL('/watches', origin).href;
