// Against a local stand-in for Telegram's Bot API, never the real one.
import { beforeEach, describe, expect, test } from 'bun:test';
import type { CardResult } from '@/shared/search-result';
import { CARDS, plural } from '@/shared/i18n';
import {
    foundMessage,
    MAX_MESSAGE_LENGTH,
    MAX_OFFERS_PER_CARD,
    searchLink,
    TEST_MESSAGE,
    USERNAME_RETRY_MS,
    WatchNotifier
} from '@/server/watches/watch-notifier';
import { captureLogs } from '../capture-logs';
import {
    BLOCKED,
    fakeTelegram,
    LATE,
    NOON,
    TOKEN
} from '../telegram/fake-telegram';

captureLogs(); // a failed getMe is logged

const { sent, getMe, bot } = fakeTelegram();

const offer = (o: Partial<CardResult>): CardResult => ({
    shop: 'paytowin',
    name: 'Sol Ring',
    url: 'https://paytowin.example/sol-ring',
    image: null,
    price: 45,
    ...o
});

const notifier = (
    origin: string,
    now: number | (() => number),
    usernameWaitMs?: number
) => {
    const clock = typeof now === 'number' ? () => now : now;
    return new WatchNotifier(bot(clock), origin, clock, usernameWaitMs);
};

describe('foundMessage', () => {
    test('lists each card with its offers, escaped, and counts the ones past the limit', () => {
        const many = Array.from({ length: MAX_OFFERS_PER_CARD + 2 }, (_, i) =>
            offer({ url: `https://paytowin.example/${i}` })
        );
        expect(
            foundMessage([
                {
                    card: 'Sol Ring',
                    offers: [
                        offer({
                            foil: true,
                            condition: 'NM',
                            language: 'EN',
                            url: 'https://paytowin.example/a?b=1&c=<2>&d="3"'
                        }),
                        offer({
                            shop: 'traders',
                            price: null,
                            url: 'https://t.me/trader',
                            seller: {
                                name: 'Trader',
                                username: 'trader',
                                list: 'https://manabox.app/decks/x',
                                listTitle: null,
                                updatedAt: 0,
                                printing: null
                            }
                        }),
                        offer({ shop: 'manavault', price: 30, fromPrice: true })
                    ]
                },
                { card: 'Opt', offers: many }
            ])
        ).toBe(
            [
                '🔔 <b>З’явилися в наявності</b>',
                '',
                '<b>Sol Ring</b>',
                '• <a href="https://paytowin.example/sol-ring">Mana Vault</a>: від 30 ₴',
                '• <a href="https://paytowin.example/a?b=1&amp;c=&lt;2&gt;&amp;d=&quot;3&quot;">PayToWin</a>: 45 ₴ · foil · NM · EN',
                '• <a href="https://t.me/trader">Гравці</a>: @trader',
                '',
                '<b>Opt</b>',
                ...Array.from(
                    { length: MAX_OFFERS_PER_CARD },
                    (_, i) =>
                        `• <a href="https://paytowin.example/${i}">PayToWin</a>: 45 ₴`
                ),
                '• і ще 2 пропозиції'
            ].join('\n')
        );
    });

    test('the cheapest offers are the ones listed; players’ come after the shops’, by their USD price', () => {
        const trader = (username: string, usdPrice?: number) =>
            offer({
                shop: 'traders',
                price: null,
                usdPrice,
                seller: {
                    name: username,
                    username,
                    list: 'https://manabox.app/decks/x',
                    listTitle: null,
                    updatedAt: 0,
                    printing: null
                }
            });
        const listed = (offers: CardResult[]) =>
            foundMessage([{ card: 'Sol Ring', offers }])
                .split('\n')
                .filter((line) => line.startsWith('•'))
                .map((line) => line.replace(/<[^>]+>/g, ''));
        const shops = [90, 80, 70, 60, 50, 40].map((price) => offer({ price }));

        expect(listed([trader('one', 1), ...shops])).toEqual([
            ...[40, 50, 60, 70, 80].map((price) => `• PayToWin: ${price} ₴`),
            '• і ще 2 пропозиції'
        ]);
        expect(
            listed([
                trader('unpriced'),
                trader('dear', 3),
                offer({ shop: 'carton', price: null }),
                trader('cheap', 0.5),
                offer({ price: 90 })
            ])
        ).toEqual([
            '• PayToWin: 90 ₴',
            '• Гравці: @cheap',
            '• Гравці: @dear',
            '• Гравці: @unpriced',
            '• CartOn: '
        ]);
    });

    test('a trader without a username is named by their name (ADR 0024)', () => {
        const message = foundMessage([
            {
                card: 'Sol Ring',
                offers: [
                    offer({
                        shop: 'traders',
                        price: null,
                        url: 'https://t.me/c/1523138310/10',
                        seller: {
                            name: 'Олег <3',
                            username: null,
                            list: 'https://manabox.app/decks/x',
                            listTitle: null,
                            updatedAt: 0,
                            printing: null
                        }
                    })
                ]
            }
        ]);
        expect(message).toContain(
            '• <a href="https://t.me/c/1523138310/10">Гравці</a>: Олег &lt;3'
        );
    });

    test('lists the cards that fit in one message and counts the rest', () => {
        const long = (i: number) =>
            offer({ url: `https://paytowin.example/${'x'.repeat(150)}/${i}` });
        const found = Array.from({ length: 30 }, (_, i) => ({
            card: `Card ${i}`,
            offers: Array.from({ length: MAX_OFFERS_PER_CARD }, (_, j) =>
                long(j)
            )
        }));
        const message = foundMessage(found);
        expect(message.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH + 30);
        const listed = message.match(/<b>Card \d+<\/b>/g)!.length;
        expect(listed).toBeGreaterThan(0);
        expect(listed).toBeLessThan(30);
        expect(
            message.endsWith(`<b>і ще ${plural(30 - listed, CARDS)}</b>`)
        ).toBe(true);
        expect(foundMessage(found.slice(0, listed))).not.toContain('і ще');
    });

    test('searchLink opens the site with the cards searched', () => {
        expect(
            searchLink('https://cards.example', ['Sol Ring', 'Fire // Ice'])
        ).toBe('https://cards.example/?q=Sol+Ring&q=Fire+%2F%2F+Ice');
    });
});

describe('WatchNotifier', () => {
    const found = [{ card: 'Sol Ring', offers: [offer({})] }];

    test('sends the user one message with a button to the search', async () => {
        await notifier('https://cards.example', NOON).send(1, found);
        expect(sent).toEqual([
            {
                path: `/bot${TOKEN}/sendMessage`,
                body: {
                    chat_id: 1,
                    text: foundMessage(found),
                    parse_mode: 'HTML',
                    link_preview_options: { is_disabled: true },
                    disable_notification: false,
                    reply_markup: {
                        inline_keyboard: [
                            [
                                {
                                    text: 'Відкрити пошук',
                                    url: 'https://cards.example/?q=Sol+Ring'
                                }
                            ]
                        ]
                    }
                }
            }
        ]);
    });

    test('at night it arrives silently; in dev the link goes in the text', async () => {
        await notifier('http://localhost:3000', LATE).send(1, found);
        expect(sent[0]!.body).toMatchObject({
            text: `${foundMessage(found)}\n\nhttp://localhost:3000/?q=Sol+Ring`,
            disable_notification: true
        });
        expect(sent[0]!.body.reply_markup).toBeUndefined();
    });

    test('rejects when Telegram refuses, without the token in the error', async () => {
        const error = await notifier('https://cards.example', NOON)
            .send(BLOCKED, found)
            .catch((e: Error) => e);
        expect(error).toBeInstanceOf(Error);
        expect(String((error as Error).message)).not.toContain('secret-token');
    });
});

describe('the bot', () => {
    test('its username is asked of Telegram once', async () => {
        const n = notifier('https://cards.example', NOON);
        expect(await n.botUsername()).toBe('cards_bot');
        expect(await n.botUsername()).toBe('cards_bot');
        expect(getMe.calls).toBe(1);
    });

    test(`a failed lookup gives null, and is asked again after ${USERNAME_RETRY_MS / 60_000} minutes`, async () => {
        let time = NOON;
        const n = notifier('https://cards.example', () => time);
        getMe.result = null;
        expect(await n.botUsername()).toBeNull();
        getMe.result = { username: 'cards_bot' };
        time += USERNAME_RETRY_MS - 1;
        expect(await n.botUsername()).toBeNull();
        expect(getMe.calls).toBe(1);
        time += 1;
        expect(await n.botUsername()).toBe('cards_bot');
        expect(getMe.calls).toBe(2);
    });

    test('a slow lookup gives null at once, and its answer the next caller', async () => {
        const n = notifier('https://cards.example', NOON, 20);
        getMe.delayMs = 100;
        expect(await n.botUsername()).toBeNull();
        await Bun.sleep(150);
        expect(await n.botUsername()).toBe('cards_bot');
        expect(getMe.calls).toBe(1);
    });

    test('the test message links to the watches page', async () => {
        await notifier('https://cards.example', NOON).sendTest(1);
        expect(sent[0]!.body).toMatchObject({
            chat_id: 1,
            text: TEST_MESSAGE,
            reply_markup: {
                inline_keyboard: [
                    [
                        {
                            text: 'Мої картки',
                            url: 'https://cards.example/watches'
                        }
                    ]
                ]
            }
        });
    });
});
