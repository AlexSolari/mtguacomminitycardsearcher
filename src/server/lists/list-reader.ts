import type { ListRefreshError } from '@/shared/account';
import { logger } from '@/server/observability/logger';
import { HttpError, ShopClient } from '@/server/outbound/shop-client';
import type { ParsedList } from '@/server/lists/list-card';
import type { CrawloraClient } from '@/server/lists/crawlora-client';
import {
    LIST_SOURCES,
    type ListLink,
    type ListSource
} from '@/server/lists/list-link';
import { parseCrawloraMtggoldfish } from '@/server/lists/parsers/crawlora-mtggoldfish';
import { parseManabox } from '@/server/lists/parsers/manabox';
import { parseMoxfield } from '@/server/lists/parsers/moxfield';
import { parseMtggoldfish } from '@/server/lists/parsers/mtggoldfish';

// Rows a list may have; each 75 without a price cost a Scryfall request (ADR 0008).
export const MAX_LIST_ROWS = 2000;

// A list is read once a day, so its source gets one request every few seconds at most, however many lists are due.
const SOURCE_INTERVAL_MS = 5_000;
const SOURCE_TIMEOUT_MS = 20_000;

// Where a source's lists are read from: the page, the headers it needs, and the parser for its body.
type Route = {
    base: string;
    page: (ref: string) => { path: string; params?: Record<string, string> };
    headers?: Record<string, string>;
    parse: (body: string) => ParsedList | null;
};

// Each parser takes the page's body: HTML for MTGGoldfish and ManaBox, JSON for Moxfield.
const ROUTES: Record<ListSource, Route> = {
    mtggoldfish: { ...LIST_SOURCES.mtggoldfish, parse: parseMtggoldfish },
    manabox: { ...LIST_SOURCES.manabox, parse: parseManabox },
    moxfield: { ...LIST_SOURCES.moxfield, parse: parseMoxfield }
};

// A refresh that failed, with the reason the owner sees (MyList.lastError).
export class ListRefreshFailure extends Error {
    constructor(
        readonly reason: ListRefreshError,
        options?: { cause?: unknown }
    ) {
        super(reason, options);
    }
}

export type ListReaderOptions = {
    // MTGGoldfish keeps its deck pages, the proxy printer included, behind a Cloudflare challenge, so with
    // CRAWLORA_API_KEY its lists are read through Crawlora (ADR 0019); without it, from the proxy printer
    crawlora?: CrawloraClient;
    clients?: Partial<Record<ListSource, ShopClient>>; // in place of the routes' own, for tests
};

// Reads a list from its source: one page, through the source's own ShopClient (its rate limit, timeout and circuit
// breaker), parsed by the source's parser.
export class ListReader {
    private readonly clients: Record<ListSource, ShopClient>;
    private readonly crawlora: CrawloraClient | undefined;

    constructor({ crawlora, clients = {} }: ListReaderOptions = {}) {
        this.crawlora = crawlora;
        const client = (source: ListSource) =>
            clients[source] ?? routeClient(ROUTES[source]);
        this.clients = {
            mtggoldfish: client('mtggoldfish'),
            manabox: client('manabox'),
            moxfield: client('moxfield')
        };
    }

    // `forImport`: a user pasted the link, rather than the refresher reading a trader's list. Imports only get a part of
    // Crawlora's quota (CRAWLORA_IMPORT_QUOTA).
    async read(
        link: ListLink,
        signal?: AbortSignal,
        { forImport = false }: { forImport?: boolean } = {}
    ): Promise<ParsedList> {
        const crawlora =
            link.source === 'mtggoldfish' ? this.crawlora : undefined;
        const client = this.clients[link.source];
        const route = ROUTES[link.source];
        const { path, params } = route.page(link.ref);
        const url = crawlora
            ? crawlora.deckUrl(link.ref)
            : client.url(path, params);
        const parse = crawlora ? parseCrawloraMtggoldfish : route.parse;
        let body: string;
        try {
            body = crawlora
                ? await crawlora.mtggoldfishDeck(link.ref, {
                      signal,
                      forImport
                  })
                : await client.fetchHtml(url, {
                      signal,
                      headers: route.headers
                  });
        } catch (err) {
            // Crawlora's spent quota is unavailable too: the refresher tries again later
            const status = err instanceof HttpError ? err.status : undefined;
            throw new ListRefreshFailure(
                status === 404 ? 'not-found' : 'unavailable',
                { cause: err }
            );
        }
        const list = parse(body);
        // what a source redesign looks like: the page came, the list wasn't where the parser looks
        if (!list) {
            logger.warn('list parser found nothing', {
                source: link.source,
                url
            });
            throw new ListRefreshFailure('unreadable');
        }
        if (list.cards.length > MAX_LIST_ROWS)
            throw new ListRefreshFailure('too-large');
        return list;
    }
}

function routeClient(route: Route) {
    return new ShopClient(route.base, {
        intervalMs: SOURCE_INTERVAL_MS,
        timeoutMs: SOURCE_TIMEOUT_MS
    });
}
