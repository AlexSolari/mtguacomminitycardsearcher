import { beforeEach, describe, expect, test } from 'bun:test';
import type { CardResult, SearchResult } from '@/shared/search-result';
import { UserStore, type User } from '@/server/auth/user-store';
import { WatchStore, type NewWatch } from '@/server/watches/watch-store';
import type { FoundCard } from '@/server/watches/watch-notifier';
import type { ShopLimit } from '@/server/search/card-search-service';
import type { CardSearcher } from '@/server/search/card-searcher';
import {
    CARDS_PER_RUN,
    CHECK_EVERY_MS,
    KEEP_EXPIRED_MS,
    offerKey,
    RUN_CRON,
    WatchChecker
} from '@/server/watches/watch-checker';
import { captureLogs } from '../capture-logs';
import { captureSpans, idOf, parentOf } from '../capture-spans';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { openTestDatabase } from '../test-database';

const logs = captureLogs();
const spans = captureSpans();
const checks = () => spans().filter((s) => s.name === 'watch check');
const DAY = 24 * 60 * 60_000;
const NOW = 100 * DAY;

const solRing: NewWatch = {
    name: 'Sol Ring',
    nameKey: 'sol ring',
    fullName: 'Sol Ring',
    maxPrice: null
};
const bonecrusher: NewWatch = {
    name: 'Bonecrusher Giant',
    nameKey: 'bonecrusher giant',
    fullName: 'Bonecrusher Giant // Stomp',
    maxPrice: null
};

const offer = (o: Partial<CardResult>): CardResult => ({
    shop: 'paytowin',
    name: 'Sol Ring',
    url: 'https://paytowin.example/sol-ring',
    image: null,
    price: 45,
    ...o
});

describe('WatchChecker', () => {
    let users: UserStore;
    let watches: WatchStore;
    let alice: User;
    let bob: User;
    // what the shops have, per card, and the calls the checker made
    let stock: Record<string, Partial<SearchResult>>;
    let searched: { card: string; fullName?: string }[];
    let messages: { chatId: number; found: FoundCard[] }[];
    let blocked: Set<number>;
    let time: number;
    let checker: WatchChecker;

    beforeEach(() => {
        const db = openTestDatabase();
        users = new UserStore(db);
        watches = new WatchStore(db);
        alice = users.login(
            { telegramId: 11, username: 'alice', displayName: 'Alice' },
            0
        );
        bob = users.login(
            { telegramId: 22, username: 'bob', displayName: 'Bob' },
            0
        );
        stock = {};
        searched = [];
        messages = [];
        blocked = new Set();
        time = NOW;
        checker = new WatchChecker(
            watches,
            {
                search: async (card, _signal, _onUpdate, fullName) => {
                    searched.push({ card, fullName });
                    return { card, links: [], errors: [], ...stock[card] };
                }
            },
            async (chatId, found) => {
                if (blocked.has(chatId)) throw new Error('HTTP 403');
                messages.push({ chatId, found });
            },
            () => time
        );
    });

    const watch = (user: User, w: NewWatch, expiresAt = NOW + DAY) =>
        watches.save(user.id, w, 0, expiresAt);

    test('tells each watcher, in one message, of the offers of their cards', async () => {
        watch(alice, solRing);
        watch(alice, bonecrusher);
        watch(bob, solRing);
        const ring = offer({});
        const giant = offer({
            name: 'Bonecrusher Giant // Stomp',
            url: 'https://paytowin.example/giant'
        });
        stock['Sol Ring'] = { links: [ring] };
        stock['Bonecrusher Giant'] = { links: [giant] };
        await checker.run();
        expect(searched).toEqual([
            { card: 'Sol Ring', fullName: 'Sol Ring' },
            {
                card: 'Bonecrusher Giant',
                fullName: 'Bonecrusher Giant // Stomp'
            }
        ]);
        expect(messages).toEqual([
            {
                chatId: 11,
                found: [
                    { card: 'Sol Ring', offers: [ring] },
                    { card: 'Bonecrusher Giant', offers: [giant] }
                ]
            },
            { chatId: 22, found: [{ card: 'Sol Ring', offers: [ring] }] }
        ]);
        expect(watches.ofUser(alice.id).map((w) => w.notifiedAt)).toEqual([
            NOW,
            NOW
        ]);
        expect(logs.map((l) => [l.message, l.user ?? l.cards])).toEqual([
            ['watchers notified', alice.id],
            ['watchers notified', bob.id],
            ['watches checked', 2]
        ]);
    });

    test("another card with the watched one's name on a face isn't news", async () => {
        watch(alice, {
            name: 'Demonic Tutor',
            nameKey: 'demonic tutor',
            fullName: 'Demonic Tutor',
            maxPrice: null
        });
        const emeritus = offer({ name: 'Emeritus of Woe // Demonic Tutor' });
        stock['Demonic Tutor'] = { links: [emeritus] };
        await checker.run();
        await checker.checkShop({
            shop: 'mwsingles',
            search: async () => [{ ...emeritus, shop: 'mwsingles' }]
        });
        expect(messages).toEqual([]);
        expect(watches.ofUser(alice.id)[0]!.seen).toEqual({});
    });

    test('only offers of the card itself, at a fixed price, count', async () => {
        watch(alice, solRing);
        stock['Sol Ring'] = {
            links: [
                offer({ name: 'Sol Ring Token', url: 'https://x/1' }),
                offer({ name: 'Sol Ring (Art Series)', url: 'https://x/2' }),
                offer({ artSeries: true, url: 'https://x/3' }),
                offer({
                    url: 'https://x/4',
                    auction: {
                        currentBid: null,
                        startingPrice: 10,
                        buyNow: null,
                        endsAt: '2025-01-01T00:00:00Z',
                        bids: 0
                    }
                }),
                offer({ price: null, url: 'https://x/5' })
            ]
        };
        await checker.run();
        expect(messages).toEqual([]);
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            checkedAt: NOW,
            notifiedAt: null,
            seen: {}
        });
    });

    test('a price limit leaves out dearer offers, and traders’ offers, which have no UAH price', async () => {
        watch(alice, { ...solRing, maxPrice: 50 });
        const cheap = offer({ url: 'https://x/cheap', price: 50 });
        stock['Sol Ring'] = {
            links: [
                cheap,
                offer({ url: 'https://x/dear', price: 51 }),
                offer({ shop: 'traders', price: null, url: 'https://t.me/x' })
            ]
        };
        await checker.run();
        expect(messages[0]!.found).toEqual([
            { card: 'Sol Ring', offers: [cheap] }
        ]);
    });

    test('a sale channel’s offer is never news: its post may be sold already', async () => {
        watch(alice, solRing); // no price limit, so traders' offers count
        const trader = offer({
            shop: 'traders',
            price: null,
            url: 'https://t.me/x'
        });
        const channel = offer({
            shop: 'traders',
            price: null,
            askingUah: 20,
            url: 'https://t.me/mtg_tradepost/1',
            seller: {
                name: 'MTG Tradepost',
                username: 'mtg_tradepost',
                list: 'https://t.me/mtg_tradepost/1',
                listTitle: null,
                updatedAt: 1,
                printing: null,
                fromChannel: {
                    channel: 'MTG Tradepost',
                    post: 'https://t.me/mtg_tradepost/1'
                }
            }
        });
        stock['Sol Ring'] = { links: [channel, trader] };
        await checker.run();
        expect(messages[0]!.found).toEqual([
            { card: 'Sol Ring', offers: [trader] }
        ]);
    });

    test('an offer is announced once; one that comes back after selling out is announced again', async () => {
        watch(alice, solRing);
        const ring = offer({});
        stock['Sol Ring'] = { links: [ring] };
        await checker.run();
        expect(messages).toHaveLength(1);

        // the same offer at another price isn't news
        time += CHECK_EVERY_MS;
        stock['Sol Ring'] = { links: [{ ...ring, price: 40 }] };
        await checker.run();
        expect(messages).toHaveLength(1);

        time += CHECK_EVERY_MS;
        stock['Sol Ring'] = { links: [] };
        await checker.run();
        time += CHECK_EVERY_MS;
        stock['Sol Ring'] = { links: [ring] };
        await checker.run();
        expect(messages).toHaveLength(2);
    });

    test('a shop that fails keeps the offers it had, so they aren’t announced again when it recovers', async () => {
        watch(alice, solRing);
        const ring = offer({});
        stock['Sol Ring'] = { links: [ring] };
        await checker.run();
        time += CHECK_EVERY_MS;
        stock['Sol Ring'] = {
            links: [],
            errors: [{ shop: 'paytowin', message: 'HTTP 503' }]
        };
        await checker.run();
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            seen: { [offerKey(ring)]: ring.price },
            stock: { [offerKey(ring)]: [ring.price] }
        });
        time += CHECK_EVERY_MS;
        stock['Sol Ring'] = { links: [ring] };
        await checker.run();
        expect(messages).toHaveLength(1);
    });

    test('a shop whose answer is partial keeps the offers it left out, and its new ones are still news', async () => {
        watch(alice, solRing);
        const [first, second, fresh] = [1, 2, 3].map((n) =>
            offer({ shop: 'carton', url: `https://carton.example/${n}` })
        ) as [CardResult, CardResult, CardResult];
        const check = async (result: Partial<SearchResult>) => {
            stock['Sol Ring'] = result;
            messages.length = 0;
            await checker.run();
            time += CHECK_EVERY_MS;
            return messages.flatMap((m) => m.found.flatMap((f) => f.offers));
        };
        await check({ links: [first, second] });
        expect(
            await check({ links: [first, fresh], partial: ['carton'] })
        ).toEqual([fresh]);
        expect(
            Object.keys(watches.ofUser(alice.id)[0]!.stock).toSorted()
        ).toEqual([first, second, fresh].map(offerKey));
        expect(await check({ links: [first, second, fresh] })).toEqual([]);
        // a whole answer without it: sold
        await check({ links: [first, fresh] });
        expect(await check({ links: [first, second, fresh] })).toEqual([
            second
        ]);
    });

    test('a message Telegram refuses leaves its offers unannounced, for the next check', async () => {
        watch(alice, solRing);
        stock['Sol Ring'] = { links: [offer({})] };
        blocked.add(11);
        await checker.run();
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            checkedAt: NOW,
            notifiedAt: null,
            seen: {},
            stock: { [offerKey(offer({}))]: [45] }
        });
        expect(logs[0]).toMatchObject({
            message: 'watch notification failed',
            level: 'warn',
            user: alice.id
        });
        blocked.clear();
        time += CHECK_EVERY_MS;
        await checker.run();
        expect(messages).toHaveLength(1);
    });

    test('what’s in stock is kept up to date while Telegram refuses the messages', async () => {
        watch(alice, solRing);
        const sold = offer({});
        stock['Sol Ring'] = { links: [sold] };
        await checker.run(); // announced
        blocked.add(11);
        const fresh = offer({ shop: 'gin', url: 'https://mtgin.example/1' });
        stock['Sol Ring'] = { links: [fresh] };
        time += CHECK_EVERY_MS;
        await checker.run();
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            seen: { [offerKey(sold)]: 45 },
            stock: { [offerKey(fresh)]: [45] }
        });
        expect(watches.ofUser(alice.id)[0]!.stock).not.toHaveProperty([
            offerKey(sold)
        ]);
        stock['Sol Ring'] = { links: [] };
        time += CHECK_EVERY_MS;
        await checker.run();
        expect(watches.ofUser(alice.id)[0]!.stock).toEqual({});
    });

    test('offers alike in all but price each count, and are one piece of news', async () => {
        watch(alice, { ...solRing, maxPrice: 200 });
        const copies = [76, 150, 300].map((price) => offer({ price }));
        stock['Sol Ring'] = { links: copies };
        await checker.run();
        expect(watches.ofUser(alice.id)[0]!.stock).toEqual({
            [offerKey(copies[0]!)]: [76, 150]
        });
        // one more copy of the same is no news, but it's in stock
        stock['Sol Ring'] = { links: [offer({ price: 60 }), ...copies] };
        time += CHECK_EVERY_MS;
        await checker.run();
        expect(watches.ofUser(alice.id)[0]!.stock).toEqual({
            [offerKey(copies[0]!)]: [60, 76, 150]
        });
        expect(messages).toHaveLength(1);
    });

    test('a card is searched again only once CHECK_EVERY_MS has passed, and at most CARDS_PER_RUN at a time', async () => {
        for (let i = 0; i < CARDS_PER_RUN + 5; i++)
            watch(alice, {
                name: `Card ${i}`,
                nameKey: `card ${i}`,
                fullName: `Card ${i}`,
                maxPrice: null
            });
        await checker.run();
        expect(searched).toHaveLength(CARDS_PER_RUN);
        await checker.run();
        expect(searched).toHaveLength(CARDS_PER_RUN + 5);
        await checker.run();
        expect(searched).toHaveLength(CARDS_PER_RUN + 5);
        time += CHECK_EVERY_MS;
        await checker.run();
        expect(searched).toHaveLength(2 * CARDS_PER_RUN + 5);
    });

    test('expired watches aren’t checked, and are deleted KEEP_EXPIRED_MS after', async () => {
        watch(alice, solRing, NOW);
        watch(alice, bonecrusher, NOW - KEEP_EXPIRED_MS);
        await checker.run();
        expect(searched).toEqual([]);
        expect(watches.ofUser(alice.id).map((w) => w.card)).toEqual([
            'Sol Ring'
        ]);
    });

    test('scraped shops get one of its cards at a time; batched shops all of them', async () => {
        const limits: { shop: string; running: number }[] = [];
        const running = new Map<string, number>();
        const fake = (shop: 'paytowin' | 'gin', batched: boolean) =>
            ({ shop, batched }) as CardSearcher;
        const searchers = [fake('paytowin', false), fake('gin', true)];
        const busy = new WatchChecker(
            watches,
            {
                search: async (card, _s, _u, _f, limit?: ShopLimit) => {
                    await Promise.all(
                        searchers.map((s) =>
                            limit!(s, async () => {
                                const n = (running.get(s.shop) ?? 0) + 1;
                                running.set(s.shop, n);
                                limits.push({ shop: s.shop, running: n });
                                await Bun.sleep(5);
                                running.set(s.shop, n - 1);
                                return [];
                            })
                        )
                    );
                    return { card, links: [], errors: [] };
                }
            },
            async () => {},
            () => time
        );
        watch(alice, solRing);
        watch(alice, bonecrusher);
        await busy.run();
        const most = (shop: string) =>
            Math.max(
                ...limits.filter((l) => l.shop === shop).map((l) => l.running)
            );
        expect(most('paytowin')).toBe(1);
        expect(most('gin')).toBe(2);
    });

    test('a run while one is going joins it; start schedules RUN_CRON once', async () => {
        watch(alice, solRing);
        await Promise.all([checker.run(), checker.run()]);
        expect(searched).toHaveLength(1);
        const jobs: string[] = [];
        let stopped = 0;
        const schedule = (cron: string) => {
            jobs.push(cron);
            return { stop: () => stopped++ };
        };
        checker.start(schedule);
        checker.start(schedule);
        expect(jobs).toEqual([RUN_CRON]);
        checker.stop();
        expect(stopped).toBe(1);
    });

    test('a pass that throws is logged, not rejected', async () => {
        watch(alice, solRing);
        const failing = new WatchChecker(
            watches,
            {
                search: async () => {
                    throw new Error('boom');
                }
            },
            async () => {},
            () => time
        );
        await failing.run();
        expect(logs[0]).toMatchObject({
            message: 'watch check failed',
            level: 'error'
        });
    });
});

describe('WatchChecker spans', () => {
    test('a pass is a span with its counts, and its searches nest under it; a pass with nothing due has none', async () => {
        const db = openTestDatabase();
        const users = new UserStore(db);
        const watches = new WatchStore(db);
        const alice = users.login(
            { telegramId: 11, username: 'alice', displayName: 'Alice' },
            0
        );
        const bob = users.login(
            { telegramId: 22, username: 'bob', displayName: 'Bob' },
            0
        );
        let time = NOW;
        // the span each search ran in
        const parents: (string | undefined)[] = [];
        const checker = new WatchChecker(
            watches,
            {
                search: async (card) => {
                    parents.push(trace.getActiveSpan()?.spanContext().spanId);
                    return { card, links: [offer({})], errors: [] };
                }
            },
            async (chatId) => {
                if (chatId === 22) throw new Error('HTTP 403');
            },
            () => time
        );
        await checker.run();
        expect(checks()).toEqual([]);

        watches.save(alice.id, solRing, 0, NOW + DAY);
        watches.save(bob.id, solRing, 0, NOW + DAY);
        await checker.run();
        const [span] = checks();
        expect(span!.attributes).toEqual({
            'watch.cards': 1,
            'watch.users_notified': 1,
            'watch.users_refused': 1
        });
        expect(parents).toEqual([idOf(span!)]);
        expect(parentOf(span!)).toBeUndefined();

        // nothing due until CHECK_EVERY_MS has passed
        time += 1;
        await checker.run();
        expect(checks()).toHaveLength(1);
    });

    test('a shop pass names its shop; a pass that throws is an error span', async () => {
        const db = openTestDatabase();
        const users = new UserStore(db);
        const watches = new WatchStore(db);
        const alice = users.login(
            { telegramId: 11, username: 'alice', displayName: 'Alice' },
            0
        );
        const checker = new WatchChecker(
            watches,
            {
                search: async () => {
                    throw new Error('boom');
                }
            },
            async () => {},
            () => NOW
        );
        const shop = (fail: boolean) =>
            ({
                shop: 'mwsingles',
                search: async () => {
                    if (fail) throw new Error('inventory not loaded');
                    return [];
                }
            }) as unknown as CardSearcher;
        await checker.checkShop(shop(false));
        expect(checks()).toEqual([]);

        watches.save(alice.id, solRing, 0, NOW + DAY);
        await checker.checkShop(shop(false));
        expect(checks()[0]!.attributes).toEqual({
            'watch.cards': 1,
            'watch.shop': 'mwsingles',
            'watch.users_notified': 0,
            'watch.users_refused': 0
        });
        await checker.run();
        expect(checks()[1]!.status.code).toBe(SpanStatusCode.ERROR);
    });
});

test('by default it runs on the real clock and Bun.cron', async () => {
    const watches = new WatchStore(openTestDatabase());
    const checker = new WatchChecker(
        watches,
        { search: async (card) => ({ card, links: [], errors: [] }) },
        async () => {}
    );
    await checker.run();
    checker.start(); // Bun.cron
    checker.stop();
});

describe('WatchChecker.checkShop', () => {
    let users: UserStore;
    let watches: WatchStore;
    let alice: User;
    let messages: { chatId: number; found: FoundCard[] }[];
    let checker: WatchChecker;
    // Magic World's stock, by card
    let stock: Record<string, CardResult[]>;
    const mwsingles = {
        shop: 'mwsingles',
        search: async (card: string) => {
            if (card === 'Broken') throw new Error('inventory not loaded');
            return stock[card] ?? [];
        }
    } as unknown as CardSearcher;
    const time = NOW;

    beforeEach(() => {
        const db = openTestDatabase();
        users = new UserStore(db);
        watches = new WatchStore(db);
        alice = users.login(
            { telegramId: 11, username: 'alice', displayName: 'Alice' },
            0
        );
        stock = {};
        messages = [];
        checker = new WatchChecker(
            watches,
            {
                search: async (card) => ({
                    card,
                    links: [
                        offer({ url: 'https://paytowin.example/sol-ring' })
                    ],
                    errors: []
                })
            },
            async (chatId, found) => void messages.push({ chatId, found }),
            () => time
        );
    });

    test('tells of new offers in the shop, keeping what the other shops had, without counting as a check', async () => {
        watches.save(alice.id, solRing, 0, NOW + DAY);
        await checker.run(); // PayToWin's offer, announced
        const fromMw = offer({
            shop: 'mwsingles',
            url: 'https://mwsingles.example/1'
        });
        stock['Sol Ring'] = [fromMw];
        // dated just before, to tell the full check's time from the shop check's
        const checked = watches.ofUser(alice.id)[0]!;
        watches.checked(checked.id, checked, NOW - 1, false);
        await checker.checkShop(mwsingles);
        expect(messages.at(-1)).toEqual({
            chatId: 11,
            found: [{ card: 'Sol Ring', offers: [fromMw] }]
        });
        const watch = watches.ofUser(alice.id)[0]!;
        const fromPtw = offer({ url: 'https://paytowin.example/sol-ring' });
        expect(watch.seen).toEqual({
            [offerKey(fromPtw)]: fromPtw.price,
            [offerKey(fromMw)]: fromMw.price
        });
        expect(watch.stock).toEqual({
            [offerKey(fromPtw)]: [fromPtw.price],
            [offerKey(fromMw)]: [fromMw.price]
        });
        // the full check's time stays
        expect(watch.checkedAt).toBe(NOW - 1);
        // the same snapshot again: nothing new
        await checker.checkShop(mwsingles);
        expect(messages).toHaveLength(2);
        // gone from the shop: forgotten, so it's news when it returns
        stock['Sol Ring'] = [];
        await checker.checkShop(mwsingles);
        expect(watches.ofUser(alice.id)[0]).toMatchObject({
            seen: { [offerKey(fromPtw)]: fromPtw.price },
            stock: { [offerKey(fromPtw)]: [fromPtw.price] }
        });
        expect(Object.keys(watches.ofUser(alice.id)[0]!.stock)).toHaveLength(1);
    });

    test('passes run one after another; a failing one is logged and the next still runs', async () => {
        watches.save(
            alice.id,
            { ...solRing, name: 'Broken', nameKey: 'broken' },
            0,
            NOW + DAY
        );
        const order: string[] = [];
        await Promise.all([
            checker.checkShop(mwsingles).then(() => order.push('shop')),
            checker.run().then(() => order.push('run'))
        ]);
        expect(order).toEqual(['shop', 'run']);
        expect(
            logs.find((l) => l.message === 'watch check failed')
        ).toMatchObject({
            level: 'error'
        });
    });
});
