import type { ListRefreshError } from '@/shared/account';
import { logger } from '@/server/observability/logger';
import { HttpError, ShopClient } from '@/server/outbound/shop-client';
import type { ParsedList } from '@/server/lists/list-card';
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
    timeoutMs?: number;
    key?: string; // the env variable holding the route's API key, named when the service refuses it
};

// Each parser takes the page's body: HTML for MTGGoldfish and ManaBox, JSON for Moxfield.
const ROUTES: Record<ListSource, Route> = {
    mtggoldfish: { ...LIST_SOURCES.mtggoldfish, parse: parseMtggoldfish },
    manabox: { ...LIST_SOURCES.manabox, parse: parseManabox },
    moxfield: { ...LIST_SOURCES.moxfield, parse: parseMoxfield }
};

// MTGGoldfish keeps its deck pages, the proxy printer included, behind a Cloudflare challenge, so with a key its lists
// are read through Crawlora's hosted API, which reads the deck page for us (ADR 0019). It reads the page live, so it
// gets longer than a page of our own.
export const crawloraRoute = (apiKey: string): Route => ({
    base: 'https://api.crawlora.net',
    page: (ref) => ({
        path: '/api/v1/mtggoldfish/deck',
        params: { id: ref, type: 'paper' }
    }),
    headers: { 'x-api-key': apiKey },
    parse: parseCrawloraMtggoldfish,
    timeoutMs: 60_000,
    key: 'CRAWLORA_API_KEY'
});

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
    // reads MTGGoldfish through Crawlora (CRAWLORA_API_KEY); without it, from MTGGoldfish's proxy printer
    crawloraKey?: string;
    clients?: Partial<Record<ListSource, ShopClient>>; // in place of the routes' own, for tests
};

// Reads a list from its source: one page, through the source's own ShopClient (its rate limit, timeout and circuit
// breaker), parsed by the source's parser.
export class ListReader {
    private readonly routes: Record<ListSource, Route>;
    private readonly clients: Record<ListSource, ShopClient>;

    constructor({ crawloraKey, clients = {} }: ListReaderOptions = {}) {
        this.routes = {
            ...ROUTES,
            ...(crawloraKey && { mtggoldfish: crawloraRoute(crawloraKey) })
        };
        const client = (source: ListSource) =>
            clients[source] ?? routeClient(this.routes[source]);
        this.clients = {
            mtggoldfish: client('mtggoldfish'),
            manabox: client('manabox'),
            moxfield: client('moxfield')
        };
    }

    async read(link: ListLink, signal?: AbortSignal): Promise<ParsedList> {
        const client = this.clients[link.source];
        const route = this.routes[link.source];
        const { path, params } = route.page(link.ref);
        const url = client.url(path, params);
        let body: string;
        try {
            body = await client.fetchHtml(url, {
                signal,
                headers: route.headers
            });
        } catch (err) {
            const status = err instanceof HttpError ? err.status : undefined;
            // a key the service doesn't take fails every list until someone replaces it
            if (route.key && (status === 401 || status === 403))
                logger.error('list source refused the API key', {
                    source: link.source,
                    key: route.key,
                    status
                });
            throw new ListRefreshFailure(
                status === 404 ? 'not-found' : 'unavailable',
                { cause: err }
            );
        }
        const list = route.parse(body);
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
        timeoutMs: route.timeoutMs ?? SOURCE_TIMEOUT_MS
    });
}
