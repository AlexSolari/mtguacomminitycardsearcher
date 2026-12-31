// Fake ShopClients for the tests that feed a searcher, reader or resolver without touching the network.
import {
    ShopClient,
    type ShopRequestInit
} from '@/server/outbound/shop-client';

type Handler = (url: string, init: ShopRequestInit) => unknown;

// A ShopClient whose `url()` is the real one and whose fetch methods are the given handlers; calling a
// method that wasn't given throws, so a test notices a request it didn't expect. Each request starts at once, so its
// `onStart` runs first.
export function fakeApiClient(
    baseUrl: string,
    handlers: {
        fetchJson?: Handler;
        fetchHtml?: Handler;
        fetchJsonWithHeaders?: Handler;
    }
) {
    const real = new ShopClient(baseUrl);
    const missing = (method: string) => () => {
        throw new Error(`unexpected ${method} on ${baseUrl}`);
    };
    const started =
        (handler: Handler): Handler =>
        (url, init) => {
            init?.onStart?.();
            return handler(url, init);
        };
    return {
        baseUrl,
        url: real.url.bind(real),
        fetchJson: started(handlers.fetchJson ?? missing('fetchJson')),
        fetchHtml: started(handlers.fetchHtml ?? missing('fetchHtml')),
        fetchJsonWithHeaders: started(
            handlers.fetchJsonWithHeaders ?? missing('fetchJsonWithHeaders')
        )
    } as unknown as ShopClient;
}

// A ShopClient that answers from `pages` (URL → body, or an error to throw) and fails on any other URL.
// `requests` records each URL with the options it was fetched with.
export function fakeClient(
    baseUrl: string,
    pages: Record<string, string | Error>
) {
    const requests: { url: string; init?: RequestInit }[] = [];
    const answer = (url: string, init?: RequestInit) => {
        requests.push({ url, init });
        const page = pages[url];
        if (page === undefined) throw new Error(`unexpected request: ${url}`);
        if (page instanceof Error) throw page;
        return page;
    };
    const client = fakeApiClient(baseUrl, {
        fetchHtml: async (url, init) => answer(url, init),
        fetchJson: async (url, init) => JSON.parse(answer(url, init))
    });
    return { client, requests, requested: () => requests.map((r) => r.url) };
}
