import type { Database } from 'bun:sqlite';

// A paid API's call allowance over windows longer than a ShopClient's spacing can hold (Crawlora's 500 a day and
// 2,000 a month), counted in the database so a restart or a redeploy doesn't hand it back.
// Each window is rolling: a day is the last 24 hours, a month the last 31 days. However the API counts its own
// (calendar days, UTC or not), we never go past it.
export type QuotaWindow = { name: string; calls: number; ms: number };

export type QuotaTake =
    | { ok: true; used: Record<string, number> } // the calls in each window, this one included
    | { ok: false; window: string; retryAfterMs: number };

export class ApiQuota {
    private readonly keepMs: number;

    constructor(
        private readonly db: Database,
        private readonly service: string,
        private readonly windows: QuotaWindow[],
        private readonly now: () => number = Date.now
    ) {
        this.keepMs = Math.max(...windows.map((w) => w.ms));
    }

    // What `take` would answer now, without counting a call.
    peek(): QuotaTake {
        return this.check(this.now());
    }

    // Counts a call if every window has room, before it's sent: a call the API counts but that fails still counts.
    take(): QuotaTake {
        return this.db.transaction((): QuotaTake => {
            const now = this.now();
            this.db.run('DELETE FROM api_calls WHERE service = ? AND at <= ?', [
                this.service,
                now - this.keepMs
            ]);
            const room = this.check(now);
            if (room.ok)
                this.db.run(
                    'INSERT INTO api_calls (service, at) VALUES (?, ?)',
                    [this.service, now]
                );
            return room;
        })();
    }

    private check(now: number): QuotaTake {
        const used: Record<string, number> = {};
        for (const w of this.windows) {
            const since = now - w.ms;
            const { n } = this.db
                .query<{ n: number }, [string, number]>(
                    'SELECT COUNT(*) AS n FROM api_calls WHERE service = ? AND at > ?'
                )
                .get(this.service, since)!;
            if (n >= w.calls) {
                // room comes back when the call that put the window over its allowance leaves it
                const { at } = this.db
                    .query<{ at: number }, [string, number, number]>(
                        'SELECT at FROM api_calls WHERE service = ? AND at > ? ORDER BY at LIMIT 1 OFFSET ?'
                    )
                    .get(this.service, since, n - w.calls)!;
                return {
                    ok: false,
                    window: w.name,
                    retryAfterMs: at + w.ms - now
                };
            }
            used[w.name] = n + 1;
        }
        return { ok: true, used };
    }
}
