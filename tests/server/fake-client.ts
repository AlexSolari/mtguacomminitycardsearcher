// Fake ShopClients for the tests that feed a searcher, reader or resolver without touching the network.
import { ShopClient } from '@/server/outbound/shop-client';

type Handler = (url: string, init: RequestInit) => unknown;

// A ShopClient whose `url()` is the real one and whose fetch methods are the given handlers; calling a
// method that wasn't given throws, so a test notices a request it didn't expect.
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
    return {
        baseUrl,
        url: real.url.bind(real),
        fetchJson: handlers.fetchJson ?? missing('fetchJson'),
        fetchHtml: handlers.fetchHtml ?? missing('fetchHtml'),
        fetchJsonWithHeaders:
            handlers.fetchJsonWithHeaders ?? missing('fetchJsonWithHeaders')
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
