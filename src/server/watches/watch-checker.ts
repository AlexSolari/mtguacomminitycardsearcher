import { isArtSeries, isExactMatch } from '@/shared/matching';
import { CHECK_EVERY_HOURS } from '@/shared/watches';
import type { CardResult, SearchResult } from '@/shared/search-result';
import type { ShopId } from '@/shared/shops';
import type { ShopLimit } from '@/server/search/card-search-service';
import { InFlightLimiter } from '@/server/http/in-flight-limiter';
import type { CardSearcher } from '@/server/search/card-searcher';
import type {
    Seen,
    Stock,
    StoredWatch,
    WatchedCard,
    WatchStore
} from '@/server/watches/watch-store';
import type { FoundCard } from '@/server/watches/watch-notifier';
import { logger } from '@/server/observability/logger';
import { withSpan } from '@/server/observability/tracing';
import { SpanKind, type Span } from '@opentelemetry/api';

// A watched card is searched again at most this often. Each check costs a request or more at every scraped shop, so
// this, with CARDS_PER_RUN, is what the feature costs the shops; announce it to users as "every few hours".
export const CHECK_EVERY_MS = CHECK_EVERY_HOURS * 60 * 60_000;
// The checker wakes this often (in-process Bun.cron, which `bun --hot` stops before each reload)…
const RUN_EVERY_MINUTES = 10;
export const RUN_CRON = `*/${RUN_EVERY_MINUTES} * * * *`;
// …and searches at most this many due cards; past CHECK_CAPACITY, checks come less often (ADR 0014).
export const CARDS_PER_RUN = 20;
// How many distinct cards can be checked every CHECK_EVERY_HOURS; moderators see the watched cards against it.
export const CHECK_CAPACITY =
    CARDS_PER_RUN * (CHECK_EVERY_MS / (RUN_EVERY_MINUTES * 60_000));
// A run's cards at each scraped shop at once: one, so the checker never takes more of a shop's queue than a person
// does. Batched shops take the whole run, which goes out in a request or two.
const SCRAPED_AT_ONCE = 1;
// Expired watches are deleted this long after: the user has had time to see and renew them on /watches.
export const KEEP_EXPIRED_MS = 30 * 24 * 60 * 60_000;

type CardSearch = {
    search(
        card: string,
        signal?: AbortSignal,
        onUpdate?: (partial: SearchResult) => void,
        fullName?: string,
        limit?: ShopLimit
    ): Promise<SearchResult>;
};

type Notify = (chatId: number, found: FoundCard[]) => Promise<void>;

type Schedule = (cron: string, handler: () => unknown) => { stop(): unknown };

// What tells two offers apart, so each is announced once. Not the price: a shop changing it isn't news.
export const offerKey = (l: CardResult) =>
    [
        l.shop,
        l.url,
        l.seller?.list ?? '',
        l.name,
        l.foil ? 'foil' : '',
        l.condition ?? '',
        l.language ?? ''
    ].join('|');

const keyShop = (key: string) => key.slice(0, key.indexOf('|')) as ShopId;

// An offer of the card itself, for sale at a fixed price: no auctions, art cards or other cards' fuzzy matches.
// Traders' offers have no UAH price, so they count only for a watch without one. A sale channel's are left out: its
// post may be sold already (ADR 0020).
function inStock(links: CardResult[], card: WatchedCard): CardResult[] {
    return links.filter(
        (l) =>
            isExactMatch(l.name, card.name, card.fullName) &&
            !l.auction &&
            !l.seller?.fromChannel &&
            !isArtSeries(l) &&
            (l.price !== null || l.shop === 'traders')
    );
}

const withinPrice = (l: CardResult, maxPrice: number | null) =>
    maxPrice === null || (l.price !== null && l.price <= maxPrice);

type Found = {
    chatId: number;
    cards: FoundCard[];
    watches: { watch: StoredWatch; seen: Seen; stock: Stock }[];
};

// Searches watched cards when they're due and tells their watchers, in one message each, of offers that weren't
// there at the last check. Runs in the server process; when a check happened is in the database, so it survives
// restarts. Magic World's stock is in memory, so each new snapshot is checked for every watched card at once
// (checkShop), at no cost to anyone (ADR 0014).
export class WatchChecker {
    private running: Promise<void> | null = null;
    // passes run one after another, so two never update the same watch from different searches
    private queue: Promise<void> = Promise.resolve();
    private job: { stop(): unknown } | undefined;
    private readonly limiter = new InFlightLimiter(SCRAPED_AT_ONCE);
    private readonly batchedLimiter = new InFlightLimiter(CARDS_PER_RUN);

    constructor(
        private readonly watches: WatchStore,
        private readonly cardSearch: CardSearch,
        private readonly notify: Notify,
        private readonly now = () => Date.now()
    ) {}

    start(schedule: Schedule = (cron, handler) => Bun.cron(cron, handler)) {
        this.job ??= schedule(RUN_CRON, () => this.run());
    }

    stop() {
        this.job?.stop();
        this.job = undefined;
    }

    // One pass over the due cards. A pass still going when the next tick comes is left to finish. Never rejects.
    run(): Promise<void> {
        this.running ??= this.chain(() => this.pass()).finally(
            () => (this.running = null)
        );
        return this.running;
    }

    // Every watched card, against one shop that searches what's already in memory (Magic World's synced stock): only
    // that shop's offers are compared and recorded. Never rejects.
    checkShop(searcher: CardSearcher): Promise<void> {
        return this.chain(() => this.shopPass(searcher));
    }

    private chain(task: () => Promise<void>): Promise<void> {
        const done = this.queue
            .then(task)
            .catch((error) => logger.error('watch check failed', { error }));
        this.queue = done;
        return done;
    }

    private async pass() {
        const startedAt = this.now();
        this.watches.purgeExpired(startedAt - KEEP_EXPIRED_MS);
        const due = this.watches.due(
            startedAt,
            startedAt - CHECK_EVERY_MS,
            CARDS_PER_RUN
        );
        if (due.length === 0) return;
        // a pass's searches and messages nest under it in a trace; a pass with nothing due (most of them) has none
        await withSpan(
            'watch check',
            SpanKind.INTERNAL,
            { 'watch.cards': due.length },
            (span) => this.check(due, span)
        );
    }

    private async check(due: WatchedCard[], span: Span) {
        const limit: ShopLimit = (searcher, run) =>
            (searcher.batched ? this.batchedLimiter : this.limiter).run(
                searcher.shop,
                run
            );
        const results = await Promise.all(
            due.map(async (card) => ({
                card,
                result: await this.cardSearch.search(
                    card.name,
                    undefined,
                    undefined,
                    card.fullName,
                    limit
                )
            }))
        );
        const at = this.now();
        const found = new Map<number, Found>();
        for (const { card, result } of results) {
            // a shop that failed says nothing about its offers, and one whose answer is partial nothing about those
            // it left out: keep what it had, so they aren't announced again
            const unsure = new Set([
                ...result.errors.map((e) => e.shop),
                ...(result.partial ?? [])
            ]);
            this.compare(
                card,
                inStock(result.links, card),
                at,
                found,
                (k) => unsure.has(keyShop(k)),
                true
            );
        }
        await this.send(found, at, true, span);
        logger.info('watches checked', {
            cards: due.length,
            users: found.size
        });
    }

    private async shopPass(searcher: CardSearcher) {
        const at = this.now();
        const cards = this.watches.watched(at);
        if (cards.length === 0) return;
        await withSpan(
            'watch check',
            SpanKind.INTERNAL,
            { 'watch.cards': cards.length, 'watch.shop': searcher.shop },
            (span) => this.checkShopStock(searcher, cards, at, span)
        );
    }

    private async checkShopStock(
        searcher: CardSearcher,
        cards: WatchedCard[],
        at: number,
        span: Span
    ) {
        const found = new Map<number, Found>();
        for (const card of cards) {
            const links = await searcher.search(
                card.name,
                undefined,
                card.fullName
            );
            // the other shops' offers weren't looked at: keep them as they were
            this.compare(
                card,
                inStock(links, card),
                at,
                found,
                (k) => keyShop(k) !== searcher.shop,
                false
            );
        }
        await this.send(found, at, false, span);
        logger.info('watches checked', {
            shop: searcher.shop,
            cards: cards.length,
            users: found.size
        });
    }

    // A card's offers against each watch on it: what's new goes in `found` for its owner, to be sent; a watch with
    // nothing new is recorded at once. `keep`: the earlier offers this search says nothing about; `full`, see send.
    private compare(
        card: WatchedCard,
        offers: CardResult[],
        at: number,
        found: Map<number, Found>,
        keep: (key: string) => boolean,
        full: boolean
    ) {
        for (const watch of this.watches.watchers(card.nameKey, at)) {
            const matching = offers.filter((l) =>
                withinPrice(l, watch.maxPrice)
            );
            // kept offers keep the price they were found at; a found one's is its price now
            const kept = <T>(offers: Record<string, T>): Record<string, T> =>
                Object.fromEntries(
                    Object.entries(offers).filter(([key]) => keep(key))
                );
            const seen: Seen = kept(watch.seen);
            const stock: Stock = kept(watch.stock);
            for (const [key, alike] of Map.groupBy(matching, offerKey)) {
                stock[key] = alike.map((l) => l.price);
                seen[key] = alike[0]!.price;
            }
            const fresh = matching.filter(
                (l) => !Object.hasOwn(watch.seen, offerKey(l))
            );
            if (fresh.length === 0) {
                this.watches.checked(
                    watch.id,
                    { seen, stock },
                    at,
                    false,
                    full
                );
                continue;
            }
            const mine = found.get(watch.userId) ?? {
                chatId: watch.telegramId,
                cards: [],
                watches: []
            };
            mine.cards.push({ card: watch.card, offers: fresh });
            mine.watches.push({ watch, seen, stock });
            found.set(watch.userId, mine);
        }
    }

    // One message per user; `full`: a check of every shop, which counts as the watches' check (checkedAt). The pass's
    // span gets how many were told, and how many Telegram refused.
    private async send(
        found: Map<number, Found>,
        at: number,
        full: boolean,
        span: Span
    ) {
        let refused = 0;
        for (const [user, { chatId, cards, watches }] of found) {
            let sent = true;
            try {
                await this.notify(chatId, cards);
                logger.info('watchers notified', { user, cards: cards.length });
            } catch (error) {
                // usually a 403: the user hasn't pressed Start in the bot. The offers stay unannounced, for the next
                // check to try again. Their Telegram id stays out of the log, like every user's.
                sent = false;
                refused++;
                logger.warn('watch notification failed', { user, error });
            }
            // what's in stock is recorded either way: /watches shows it, most of all to those the bot can't reach
            for (const { watch, seen, stock } of watches)
                this.watches.checked(
                    watch.id,
                    { seen: sent ? seen : watch.seen, stock },
                    at,
                    sent,
                    full
                );
        }
        span.setAttributes({
            'watch.users_notified': found.size - refused,
            'watch.users_refused': refused
        });
    }
}
