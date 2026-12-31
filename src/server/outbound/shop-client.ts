import { SpanKind } from '@opentelemetry/api';
import PQueue from 'p-queue';
import {
    CircuitBreaker,
    FAILURES_TO_OPEN,
    OPEN_MS,
    ShopUnavailableError,
    type Verdict
} from '@/server/outbound/circuit-breaker';
import { logger } from '@/server/observability/logger';
import { withSpan } from '@/server/observability/tracing';

// Each card searcher owns one client, so every shop gets its own request queue. A deck list fans out to
// (cards × shops) requests, and firing them all at once gets us rate-limited (HTTP 429). So requests to a shop
// are spaced out: each one starts at least `intervalMs` after the previous one. Shops don't wait on each other.

export type RequestDetails = {
    url?: string;
    method?: string;
    contentType?: string;
    body?: string; // the start of the response body, see bodySnippet
    cause?: unknown;
};

// A failed shop request, with the request and the start of the response for the logs (serializeError keeps these
// fields). The message is shown to users (SearchError.message), so it stays short (ADR 0003).
export class ShopRequestError extends Error {
    readonly url?: string;
    readonly method?: string;
    readonly contentType?: string;
    readonly body?: string;

    constructor(message: string, { cause, ...details }: RequestDetails = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.url = details.url;
        this.method = details.method;
        this.contentType = details.contentType;
        this.body = details.body;
    }
}

// Keeps the status so callers can tell a block (403) from other failures, and the response's headers for an API whose
// statuses carry more (Retry-After, or a 304's ETag). The headers aren't logged (serializeError leaves them out).
export class HttpError extends ShopRequestError {
    override readonly name = 'HttpError';
    readonly headers?: Headers;

    constructor(
        readonly status: number,
        { headers, ...details }: RequestDetails & { headers?: Headers } = {}
    ) {
        super(`HTTP ${status}`, details);
        this.headers = headers;
    }
}

// A 200 whose body isn't the JSON asked for, typically a bot challenge or maintenance page served as HTML.
export class InvalidJsonError extends ShopRequestError {
    override readonly name = 'InvalidJsonError';
}

export class RequestTimeoutError extends ShopRequestError {
    override readonly name = 'RequestTimeoutError';
}

// Enough to show an API's error message, short of logging a whole HTML error page.
const MAX_ERROR_BODY = 500;

const bodySnippet = (text: string) =>
    text.length > MAX_ERROR_BODY
        ? `${text.slice(0, MAX_ERROR_BODY)}…`
        : text || undefined;

const responseDetails = (res: Response, method = 'GET', secret?: string) => ({
    url: secret ? res.url.replaceAll(secret, '[secret]') : res.url,
    method,
    contentType: res.headers.get('content-type') ?? undefined
});

export type ShopClientOptions = {
    intervalMs?: number; // minimum gap between request starts, e.g. 500 for a touchier shop
    timeoutMs?: number; // per request, counted from when it actually starts (after waiting for its slot)
    maxWaitMs?: number; // a request that would wait longer than this for its slot fails at once (see waitForSlot)
    failuresToOpen?: number;
    openMs?: number;
    // A credential in the URL (Telegram's bot token goes in the path): shown as [secret] in spans and errors, so
    // it never reaches the logs, the traces or Sentry.
    secret?: string;
};

// `onStart` is called once the request has its slot, just before it's sent: for counting requests that cost something,
// which one refused by the queue or the circuit breaker doesn't. If it throws, nothing is sent and the request fails
// with that error, which says nothing about the shop.
export type ShopRequestInit = RequestInit & { onStart?: () => void };

// Statuses that mean the shop (or the proxy in front of it) is down, not that this request failed. A 500 can be one
// card's query tripping the shop's search, so it doesn't count.
const DOWN_STATUSES = new Set([502, 503, 504]);

type Fetched = { res: Response; text: string };

export class ShopClient {
    private readonly intervalMs: number;
    private readonly timeoutMs: number;
    private readonly maxWaitMs: number;
    private readonly host: string;
    // Only the starts are queued (see waitForSlot), one per `intervalMs`; `strict` keeps two from starting back to
    // back at a window boundary (ADR 0003).
    private readonly queue: PQueue;
    private readonly breaker: CircuitBreaker;
    private readonly secret: string | undefined;

    // `baseUrl` is the shop's origin, e.g. "https://carton.cards"; paths and `url()` resolve against it.
    constructor(
        readonly baseUrl: string,
        {
            intervalMs = 200,
            timeoutMs = 15_000,
            maxWaitMs = 30_000,
            failuresToOpen = FAILURES_TO_OPEN,
            openMs = OPEN_MS,
            secret
        }: ShopClientOptions = {}
    ) {
        this.secret = secret || undefined;
        this.host = new URL(baseUrl).host;
        this.intervalMs = intervalMs;
        this.timeoutMs = timeoutMs;
        this.maxWaitMs = maxWaitMs;
        this.queue = new PQueue({
            interval: intervalMs,
            intervalCap: 1,
            strict: true
        });
        // logged once per outage; the card searches it fails aren't (see CardSearchService)
        this.breaker = new CircuitBreaker(
            () =>
                logger.warn('shop not responding, pausing its requests', {
                    host: this.host,
                    pause_s: openMs / 1000
                }),
            failuresToOpen,
            openMs
        );
    }

    private masked(text: string): string {
        return this.secret ? text.replaceAll(this.secret, '[secret]') : text;
    }

    // An error on its way out, with the secret masked in its message and URL. Masked before the span records it.
    private maskError(err: unknown): unknown {
        if (!this.secret || !(err instanceof Error)) return err;
        err.message = this.masked(err.message);
        const withUrl = err as Error & { url?: unknown };
        if (typeof withUrl.url === 'string')
            withUrl.url = this.masked(withUrl.url);
        return err;
    }

    // ("/search", { q: "Sol Ring" }) → "https://carton.cards/search?q=Sol+Ring"
    // A parameter that repeats goes as pairs: [["names[]", "Opt"], ["names[]", "Daze"]].
    url(
        path: string,
        params?: Record<string, string> | [string, string][]
    ): string {
        const url = new URL(path, this.baseUrl);
        if (params) url.search = new URLSearchParams(params).toString();
        return url.href;
    }

    // A hanging shop would otherwise keep its card's search (and the UI spinner) waiting forever.
    // The timeout signal also covers reading the body, so a stalled res.text() times out too.
    // `init.signal` (the caller giving up) is honoured alongside it, both in the queue and during the request.
    // Takes a path or an absolute URL on the shop's own host. Another host would dodge that host's rate limit.
    // Each request, body included, tells the circuit breaker whether the shop answered.
    private async fetch(
        url: string,
        init: ShopRequestInit = {}
    ): Promise<Fetched> {
        const target = new URL(url, this.baseUrl);
        if (target.host !== this.host)
            throw new Error(`${target.host} is not ${this.host}`);
        this.breaker.admit();
        const opened = this.breaker.opened;
        let verdict: Verdict = null;
        try {
            return await this.send(target, init, opened, (v) => {
                verdict = v;
            });
        } finally {
            this.breaker.settle(verdict);
        }
    }

    private send(
        target: URL,
        init: ShopRequestInit,
        opened: AbortSignal,
        judge: (verdict: Verdict) => void
    ): Promise<Fetched> {
        const { signal, onStart, ...rest } = init;
        // A client span by hand (Bun's fetch isn't auto-instrumented), started before the wait for a slot. The query
        // goes in `url.query`, never in `url.full` (ADR 0003).
        return withSpan(
            `${rest.method ?? 'GET'} ${this.host}`,
            SpanKind.CLIENT,
            {
                'http.request.method': rest.method ?? 'GET',
                'server.address': this.host,
                'url.scheme': target.protocol.replace(/:$/, ''),
                'url.path': this.masked(target.pathname),
                'url.full': this.masked(`${target.origin}${target.pathname}`),
                ...(target.search && {
                    'url.query': this.masked(target.search.slice(1))
                })
            },
            async (span) => {
                const queued = performance.now();
                await this.waitForSlot(signal ?? undefined, opened);
                span.setAttribute(
                    'shop.queue_wait_ms',
                    Math.round(performance.now() - queued)
                );
                onStart?.();
                const timeout = AbortSignal.timeout(this.timeoutMs);
                // past the queue, a failure is the shop's (it's down, or dropped the connection), unless the caller
                // gave up
                try {
                    let res: Response;
                    try {
                        res = await fetch(target, {
                            ...rest,
                            signal: signal
                                ? AbortSignal.any([signal, timeout])
                                : timeout
                        });
                    } catch (err) {
                        if (timeout.aborted)
                            throw this.timeoutError(err, {
                                url: target.href,
                                method: rest.method ?? 'GET'
                            });
                        throw err;
                    }
                    const text = await this.readBody(res, rest.method);
                    judge(DOWN_STATUSES.has(res.status) ? 'down' : 'up');
                    return { res, text };
                } catch (err) {
                    if (!signal?.aborted) judge('down');
                    throw this.maskError(err);
                }
            },
            {
                statusOf: ({ res }) => res.status,
                signal: signal ?? undefined
            }
        );
    }

    async fetchHtml(url: string, init?: ShopRequestInit): Promise<string> {
        const { res, text } = await this.fetch(url, init);
        if (!res.ok)
            throw new HttpError(res.status, {
                ...responseDetails(res, init?.method, this.secret),
                body: bodySnippet(text),
                headers: res.headers
            });
        return text;
    }

    // Parsed from the text, not with res.json(), so a body that isn't JSON can be shown in the error (ADR 0003).
    async fetchJson<T = unknown>(
        url: string,
        init?: ShopRequestInit
    ): Promise<T> {
        return (await this.fetchJsonWithHeaders<T>(url, init)).json;
    }

    // fetchJson, with the response's headers (an ETag, a time to come back), for an API that answers in them.
    async fetchJsonWithHeaders<T = unknown>(
        url: string,
        init?: ShopRequestInit
    ): Promise<{ json: T; headers: Headers }> {
        const { res, text } = await this.fetch(url, init);
        const details = () => ({
            ...responseDetails(res, init?.method, this.secret),
            body: bodySnippet(text)
        });
        // a 304 too: the caller asked with If-None-Match, and tells it apart by its status
        if (!res.ok)
            throw new HttpError(res.status, {
                ...details(),
                headers: res.headers
            });
        try {
            return { json: JSON.parse(text) as T, headers: res.headers };
        } catch (err) {
            const type = res.headers.get('content-type')?.split(';')[0];
            throw new InvalidJsonError(
                type ? `expected JSON, got ${type}` : 'expected JSON',
                { ...details(), cause: err }
            );
        }
    }

    // The timeout signal also covers the body, so a stalled read is a timeout too, not a bare DOMException.
    // An error body that fails to read is a best effort: the status still says enough.
    private async readBody(res: Response, method?: string): Promise<string> {
        try {
            return await res.text();
        } catch (err) {
            if (!res.ok) return '';
            if ((err as Error)?.name === 'TimeoutError')
                throw this.timeoutError(
                    err,
                    responseDetails(res, method, this.secret)
                );
            throw err;
        }
    }

    private timeoutError(cause: unknown, details: RequestDetails) {
        return new RequestTimeoutError(
            `timeout after ${this.timeoutMs / 1000}s`,
            { ...details, cause }
        );
    }

    // Resolves when this request may start. The queued task is empty: the queue only spaces out the starts, and
    // the fetch itself runs outside it. A request whose caller gives up leaves the queue (p-queue drops a task
    // whose signal aborts while it waits), freeing its place for the requests behind it.
    // The queue is shared by every user, so its backlog is capped: past `maxWaitMs`, a request fails fast instead
    // of growing the queue. Otherwise a flood of searches would push every later search minutes back.
    // `opened` (the circuit breaker's) takes every waiting request out of the queue once the shop is found down.
    private async waitForSlot(
        signal: AbortSignal | undefined,
        opened: AbortSignal
    ): Promise<void> {
        signal?.throwIfAborted();
        // estimated wait at the back of the queue: one interval per queued request, plus one if the current
        // interval's start is already taken
        const ahead = this.queue.size + (this.queue.isRateLimited ? 1 : 0);
        if (ahead * this.intervalMs > this.maxWaitMs)
            throw new Error('server busy');
        try {
            await this.queue.add(() => {}, {
                signal: signal ? AbortSignal.any([signal, opened]) : opened
            });
        } catch (err) {
            if (opened.aborted && !signal?.aborted)
                throw new ShopUnavailableError();
            throw err;
        }
    }
}
