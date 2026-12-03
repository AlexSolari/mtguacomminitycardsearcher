// A request budget for an API that allows `capacity` requests in a fixed window opened by its first request (Mana
// Vault's). Requests go out at once while the window has budget left; once it's spent, they wait for the next one.
// The window is timed from when its first request settles, so it never ends before the API's (ADR 0002).
export class WindowBudget {
    private used = 0;
    private windowEnd = 0; // when the current window ends; Infinity while its first request is in flight
    private opening = false; // the window's first request hasn't settled yet

    constructor(
        private readonly capacity: number,
        private readonly windowMs: number,
        // a request that would wait longer than this for the next window fails at once (as ShopClient's queue does)
        private readonly maxWaitMs = 30_000,
        private readonly now = () => Date.now()
    ) {}

    async run<T>(
        cost: number,
        fn: () => Promise<T>,
        signal?: AbortSignal
    ): Promise<T> {
        await this.acquire(cost, signal);
        try {
            return await fn();
        } finally {
            if (this.opening) {
                this.opening = false;
                this.windowEnd = this.now() + this.windowMs;
            }
        }
    }

    // After a 429 the API has counted more than we have (another client on our IP, clock drift): nothing more goes
    // out until the window ends.
    exhaust() {
        this.used = this.capacity;
    }

    private async acquire(cost: number, signal?: AbortSignal) {
        for (;;) {
            signal?.throwIfAborted();
            const now = this.now();
            if (!this.opening && now >= this.windowEnd) {
                this.used = 0;
                this.opening = true;
                this.windowEnd = Infinity;
            }
            if (this.used + cost <= this.capacity) {
                this.used += cost;
                return;
            }
            const wait = this.windowEnd - now;
            if (wait > this.maxWaitMs) throw new Error('server busy');
            await sleep(wait, signal);
        }
    }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal!.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
