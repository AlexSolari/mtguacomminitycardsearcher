import { serve } from 'bun';
import index from '@/index.html';
import { CachedCardSearcher } from '@/server/search/cached-card-searcher';
import { CardIndex } from '@/server/scryfall/card-index';
import { CardSearchService } from '@/server/search/card-search-service';
import { InFlightLimiter } from '@/server/http/in-flight-limiter';
import { logger } from '@/server/observability/logger';
import { ScryfallNameResolver } from '@/server/scryfall/name-resolver';
import { scryfallClient } from '@/server/scryfall/scryfall-client';
import { CartonCardSearcher } from '@/server/shops/carton/carton-card-searcher';
import { CitadelCardSearcher } from '@/server/shops/citadel/citadel-card-searcher';
import { TraderListSearcher } from '@/server/lists/trader-list-searcher';
import { GinCardSearcher } from '@/server/shops/gin/gin-card-searcher';
import { KartotekaCardSearcher } from '@/server/shops/kartoteka/kartoteka-card-searcher';
import { MagicswampCardSearcher } from '@/server/shops/magicswamp/magicswamp-card-searcher';
import { ManavaultCardSearcher } from '@/server/shops/manavault/manavault-card-searcher';
import { MwsinglesCardSearcher } from '@/server/shops/mwsingles/mwsingles-card-searcher';
import {
    inventoryPath,
    MwsinglesInventory
} from '@/server/shops/mwsingles/mwsingles-inventory';
import { NerdikCardSearcher } from '@/server/shops/nerdik/nerdik-card-searcher';
import { PaytowinCardSearcher } from '@/server/shops/paytowin/paytowin-card-searcher';
import { clickHandler } from '@/server/search/click-route';
import { searchHandler } from '@/server/search/search-route';
import { MAX_CARDS_PER_REQUEST } from '@/shared/search-request';
import { clientId } from '@/server/http/client-id';
import { fontRoutes } from '@/server/http/font-files';
import { VisitorIds } from '@/server/observability/visitor-id';
import { adminIds, authHandlers } from '@/server/auth/auth-route';
import {
    publicOrigin,
    TelegramLogin,
    telegramLoginConfig
} from '@/server/auth/telegram-login';
import {
    AdminNotifier,
    adminNotifierConfig
} from '@/server/lists/admin-notifier';
import { databasePath, openDatabase } from '@/server/db/database';
import { UserStore } from '@/server/auth/user-store';
import { ListStore } from '@/server/lists/list-store';
import { ChannelStore } from '@/server/lists/channel-store';
import { listsHandlers } from '@/server/lists/lists-route';
import { adminHandlers } from '@/server/lists/admin-route';
import { channelsHandlers } from '@/server/lists/channels-route';
import { PriceCache } from '@/server/lists/price-cache';
import { ListPrices } from '@/server/lists/list-prices';
import { CrawloraClient } from '@/server/lists/crawlora-client';
import { ListReader } from '@/server/lists/list-reader';
import { listImportHandler } from '@/server/lists/list-import-route';
import { ListRefresher } from '@/server/lists/list-refresher';
import {
    ChatFeedIngest,
    MAX_CHAT_FEED_BYTES
} from '@/server/lists/chat-feed-ingest';
import { ROBOTS_TXT } from '@/server/http/robots';
import { chatFeedHandler } from '@/server/lists/chat-feed-route';
import { WatchStore } from '@/server/watches/watch-store';
import { watchesHandlers } from '@/server/watches/watches-route';
import { WatchChecker } from '@/server/watches/watch-checker';
import { WatchNotifier } from '@/server/watches/watch-notifier';
import { TelegramBot } from '@/server/telegram/telegram-bot';
import { StatsStore } from '@/server/stats/stats-store';
import { statsHandlers } from '@/server/stats/stats-route';
import { WeeklyDigest } from '@/server/stats/weekly-digest';
import { NbuRate } from '@/server/nbu/nbu-rate';
import { usdRateHandler } from '@/server/nbu/usd-rate-route';
import {
    donateCardNumber,
    donateLink,
    supportHandler
} from '@/server/support/support-route';

// Cards one client may have at one shop at once (see ShopLimits). 6 is what one browser tab had in flight when it
// sent a card per request, so no shop gets more of a client's requests at once than before.
const CARDS_PER_SHOP = 6;

const dbPath = databasePath();
const db = openDatabase(dbPath);
const listStore = new ListStore(db);
const channelStore = new ChannelStore(db);
// what was searched and opened, for the moderators' statistics; never who (ADR 0016)
const stats = new StatsStore(db);

// Magic World's stock, synced hourly from its partner API; the last snapshot is loaded before the first search.
const mwsingles = new MwsinglesInventory(inventoryPath(dbPath));
await mwsingles.load();
mwsingles.start();

const mwsinglesSearcher = new MwsinglesCardSearcher(mwsingles);

// Each shop searcher creates its own ShopClient, so each shop has its own rate limit and request queue. Magic World
// and traders' lists are read from what's already here (the synced inventory, the database): no client, no cache.
const cardSearch = new CardSearchService([
    ...[
        new GinCardSearcher(),
        new CartonCardSearcher(),
        new ManavaultCardSearcher(),
        new NerdikCardSearcher(),
        new KartotekaCardSearcher(),
        new PaytowinCardSearcher(),
        new MagicswampCardSearcher(),
        new CitadelCardSearcher()
    ].map((searcher) => new CachedCardSearcher(searcher)),
    mwsinglesSearcher,
    new TraderListSearcher(listStore, channelStore)
]);
// Card names known without asking Scryfall (scripts/update-card-names.ts); the rest are looked up on its API.
const cardNames = await CardIndex.load();
logger.info('card name index loaded', {
    cards: cardNames.cards,
    source: cardNames.source
});

// Scryfall's /cards/collection allows 2 requests a second, shared by the name lookups and the lists' prices, so
// both go through one client and its queue.
const scryfallCollection = scryfallClient();

// one resolver for searches and watches, so both share its cache and Scryfall's limits
const names = new ScryfallNameResolver(
    undefined,
    undefined,
    scryfallCollection,
    cardNames.index
);
// one salt for both routes, so a visitor's searches and clicks share an id (ADR 0005)
const visitors = new VisitorIds();
const search = searchHandler(
    cardSearch,
    {
        shops: new InFlightLimiter(CARDS_PER_SHOP),
        // a whole request's list, so it goes out in as few batches as it can
        batched: new InFlightLimiter(MAX_CARDS_PER_REQUEST)
    },
    names,
    visitors,
    undefined,
    (visitor, result, known) => stats.recordSearch(visitor, result, known)
);
const click = clickHandler(visitors, undefined, (offer) =>
    stats.recordClick(offer)
);
// the NBU's dollar rate for the mixed order, fetched at most once a Kyiv day (ADR 0023)
const usdRate = usdRateHandler(new NbuRate());
const support = supportHandler({
    cardNumber: donateCardNumber(),
    link: donateLink()
});

const loginConfig = telegramLoginConfig();
if (!loginConfig)
    logger.info('telegram sign-in is off', {
        reason: 'TELEGRAM_CLIENT_ID or TELEGRAM_CLIENT_SECRET is not set'
    });
const users = new UserStore(db);
const admins = adminIds();
const auth = authHandlers(
    users,
    loginConfig && new TelegramLogin(loginConfig),
    admins
);
// The bot that writes to moderators and card watchers: one, so all its messages share one queue
const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const bot = botToken ? new TelegramBot(botToken) : null;
const notifierConfig = adminNotifierConfig(admins, publicOrigin());
const notifier =
    bot && notifierConfig && new AdminNotifier(notifierConfig, bot);
if (!notifier)
    logger.info('admin notifications are off', {
        reason: 'TELEGRAM_BOT_TOKEN or ADMIN_TELEGRAM_IDS is not set'
    });
// one reader for the nightly refresh and the watches' and search's imports, so each source has one client and one
// rate limit
const crawloraKey = process.env.CRAWLORA_API_KEY?.trim();
const listReader = new ListReader({
    crawlora: crawloraKey ? new CrawloraClient(crawloraKey, db) : undefined
});
if (!crawloraKey)
    logger.info('MTGGoldfish lists are read from its proxy printer', {
        reason: 'CRAWLORA_API_KEY is not set'
    });
const importList = listImportHandler(listReader);
// Reads approved lists at night (each at its slot), and at once when a moderator approves or refreshes one.
const listPrices = new ListPrices(scryfallCollection, new PriceCache(db));
const refresher = new ListRefresher(
    listStore,
    listReader,
    listPrices,
    cardNames.index
);
refresher.start();
const lists = listsHandlers(listStore, users, auth, {
    onSubmitted: (user, added, pending) =>
        void notifier?.listsSubmitted(user, added, pending)
});
const channelAdmin = channelsHandlers(channelStore, auth, {
    names,
    images: listPrices
});
const admin = adminHandlers(listStore, users, auth, {
    onDue: (ids) => void refresher.run(ids)
});
// Takes the snapshots the chats' bot pushes: lists posted in public trade chats, for review (ADR 0015), and the
// channels' offers (ADR 0020). The key is the one the bot sends (ADR 0022).
const chatListsKey = process.env.CHATLISTS_API_KEY?.trim();
const chatFeed = chatListsKey
    ? chatFeedHandler(
          new ChatFeedIngest(
              listStore,
              (added) =>
                  void notifier?.chatListsAdded(
                      added,
                      listStore.withStatus('pending').length
                  ),
              {
                  store: channelStore,
                  names,
                  images: listPrices,
                  onNewChannels: (channels) =>
                      logger.info('sale channel waiting for review', {
                          channels
                      })
              },
              (ids) => void refresher.run(ids)
          ),
          chatListsKey
      )
    : null;
if (!chatFeed)
    logger.info('chat lists import is off', {
        reason: 'CHATLISTS_API_KEY is not set'
    });
const statsRoutes = statsHandlers(stats, auth);
// the week's statistics, to each moderator on Monday mornings
if (bot && admins.size > 0)
    new WeeklyDigest(stats, bot, {
        adminChatIds: [...admins],
        statsUrl: new URL('/stats', publicOrigin()).href
    }).start();
else
    logger.info('weekly digest is off', {
        reason: 'TELEGRAM_BOT_TOKEN or ADMIN_TELEGRAM_IDS is not set'
    });
const watchStore = new WatchStore(db);
const corrected = watchStore.correctNames();
if (corrected > 0) logger.info('watch names corrected', { watches: corrected });
// Searches watched cards every few hours and tells their watchers in Telegram; without the bot, nobody could be told,
// so watches are only stored.
const watchNotifier = bot ? new WatchNotifier(bot, publicOrigin()) : null;
if (watchNotifier) {
    const checker = new WatchChecker(watchStore, cardSearch, (chatId, found) =>
        watchNotifier.send(chatId, found)
    );
    checker.start();
    // Magic World's stock is in memory: each new snapshot is checked for every watched card, without a request
    mwsingles.onUpdate(() => void checker.checkShop(mwsinglesSearcher));
} else
    logger.info('card watch notifications are off', {
        reason: 'TELEGRAM_BOT_TOKEN is not set'
    });
const watches = watchesHandlers(
    watchStore,
    auth,
    names,
    watchNotifier,
    undefined,
    listReader
);

const server = serve({
    // Bun drops a connection after 10 s without a byte (the default), and a search stays quiet while its slowest
    // shop works: up to 30 s in the shop's queue plus a 15 s timeout per request, and some searches make a few in
    // a row (CartOn's next pages and offer lists). The shop timeouts are what bound a search; this only mustn't cut in first.
    idleTimeout: 120,

    // Far above any real request but the chats' bot's snapshot (MAX_CHAT_FEED_BYTES, ADR 0022); routes that read
    // through readText / readJson cap their own bodies lower. Bun's default is 128 MB (ADR 0004).
    maxRequestBodySize: MAX_CHAT_FEED_BYTES,

    routes: {
        '/*': index,

        // API paths that match no route answer 404, not the page (ADR 0004)
        '/api/*': () => Response.json({ error: 'Not found' }, { status: 404 }),

        '/robots.txt': new Response(ROBOTS_TXT, {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        }),

        // the link preview image that index.html's og:image points at
        '/og-image.png': new Response(
            await Bun.file(new URL('./og-image.png', import.meta.url)).bytes(),
            {
                headers: {
                    'Content-Type': 'image/png',
                    'Cache-Control': 'public, max-age=86400'
                }
            }
        ),

        // the fonts index.html declares
        ...(await fontRoutes()),

        '/api/search': {
            POST: (req, server) =>
                search(req, clientId(req, server.requestIP(req)?.address))
        },

        '/api/click': {
            POST: (req, server) =>
                click(req, clientId(req, server.requestIP(req)?.address))
        },

        '/api/usd-rate': { GET: () => usdRate() },

        '/api/support': { GET: () => support() },

        '/api/import-list': {
            POST: (req, server) =>
                importList(req, clientId(req, server.requestIP(req)?.address))
        },

        '/api/chat-feed': {
            POST: (req, server) =>
                chatFeed
                    ? chatFeed(
                          req,
                          clientId(req, server.requestIP(req)?.address)
                      )
                    : Response.json({ error: 'Not found' }, { status: 404 })
        },

        '/api/auth/login': { GET: (req) => auth.login(req) },
        '/api/auth/callback': {
            GET: (req, server) =>
                auth.callback(
                    req,
                    clientId(req, server.requestIP(req)?.address)
                )
        },
        '/api/auth/me': {
            GET: (req) => auth.me(req),
            DELETE: (req) => auth.deleteAccount(req)
        },
        '/api/auth/logout': { POST: (req) => auth.logout(req) },

        '/api/lists': {
            GET: (req) => lists.mine(req),
            POST: (req) => lists.submit(req)
        },
        '/api/lists/rate': { POST: (req) => lists.setRate(req) },
        '/api/lists/:id': {
            DELETE: (req) => lists.remove(req, req.params.id),
            PATCH: (req) => lists.setListRate(req, req.params.id)
        },
        '/api/admin/lists': { GET: (req) => admin.queue(req) },
        '/api/admin/lists/:id': {
            POST: (req) => admin.review(req, req.params.id)
        },
        '/api/admin/refresh': { POST: (req) => admin.refresh(req) },
        '/api/admin/channels': { GET: (req) => channelAdmin.list(req) },
        '/api/admin/channels/:username': {
            POST: (req) => channelAdmin.review(req, req.params.username)
        },
        '/api/admin/channel-picks': {
            POST: (req) => channelAdmin.pick(req),
            DELETE: (req) => channelAdmin.unpick(req)
        },
        '/api/admin/sellers': { GET: (req) => admin.sellers(req) },
        '/api/admin/users/:id': {
            POST: (req) => admin.ban(req, req.params.id),
            DELETE: (req) => admin.removeUser(req, req.params.id)
        },

        '/api/stats': { GET: (req) => statsRoutes.stats(req) },
        '/api/stats/:table': {
            GET: (req) => statsRoutes.rows(req, req.params.table)
        },
        '/api/watches': {
            GET: (req) => watches.mine(req),
            POST: (req) => watches.save(req)
        },
        '/api/watches/test': { POST: (req) => watches.test(req) },
        '/api/watches/import': { POST: (req) => watches.importList(req) },
        '/api/admin/watches': { GET: (req) => watches.everyone(req) },
        '/api/admin/watches/:id': {
            DELETE: (req) => watches.removeAny(req, req.params.id)
        },
        '/api/watches/:id': {
            DELETE: (req) => watches.remove(req, req.params.id)
        }
    },

    // A throw that escapes a route handler; logging it as an error also reports it to Sentry
    error(error) {
        logger.error('request failed', { error });
        return Response.json({ error: 'Internal error' }, { status: 500 });
    },

    development: process.env.NODE_ENV !== 'production' && {
        hmr: true,
        console: true
    }
});

logger.info('server started', { url: server.url.href });
