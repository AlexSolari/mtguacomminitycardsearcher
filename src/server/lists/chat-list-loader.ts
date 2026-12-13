import type {
    ChatImportOutcome,
    ChatListEntry,
    ListStore
} from '@/server/lists/list-store';
import { parseListLink } from '@/server/lists/list-link';
import { MAX_LISTS_PER_USER } from '@/server/lists/lists-route';
import { HttpError, ShopClient } from '@/server/outbound/shop-client';
import { logger } from '@/server/observability/logger';

// Loads the sale lists that the trade chats' bot finds in public Telegram chats (ADR 0015) from its feed, hourly, and
// imports them for review. The feed (CHAT_LISTS_URL) needs `X-API-Key`; without it, it answers 404.
//
//   {"lists": [{"telegramId": 2061…, "username": "poster", "displayName": "Poster",
//               "link": "https://manabox.app/decks/AaAH…", "postUrl": "https://t.me/mtgtradeukraine/104961",
//               "chatTitle": "Торговий майданчик MTG", "postedAt": 1797113463000}, …]}

export const CHAT_LISTS_URL = 'https://chz.name/tradechat_posts.json';
// The feed's lists past this many are left out: they're newest first, and a few hundred bytes each.
export const MAX_CHAT_LISTS = 500;
// At 23 minutes past each hour, away from the list refresher's and the watch checker's ticks
export const CHAT_LISTS_CRON = '23 * * * *';

// chz.name goes offline in power outages, while the bot keeps recording posts, so a failed load is only a warning:
// the next load after it's back imports what it missed. A run this long (hourly: 6 hours) is an error once, which
// reaches Sentry, so a feed down for days or a key that stopped working gets noticed.
export const FAILURES_TO_ALERT = 6;

// A list in the feed, as the bot writes it.
type ChatList = {
    telegramId: number; // the poster's: their sign-in finds the same id
    username: string; // without the @; buyers contact them there
    displayName: string;
    link: string; // the list, as posted
    postUrl: string; // https://t.me/<chat>/<message>: public chats only
    chatTitle: string;
    postedAt: number; // ms
};

// Telegram's usernames: 5–32 letters, digits and underscores (a few old ones are 4)
const USERNAME = /^[A-Za-z0-9_]{4,32}$/;
// A public chat's post: https://t.me/<chat's username>/<message id>. Private chats' links (t.me/c/…) open only for
// their members, so their lists aren't imported (ADR 0015).
const PUBLIC_POST = /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{3,31}\/\d{1,12}$/;
const MAX_NAME = 128;

const text = (v: unknown) =>
    typeof v === 'string' && v.trim() && v.length <= MAX_NAME ? v.trim() : null;
const positive = (v: unknown) =>
    typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;

// One list of the feed, checked; null when anything in it is missing or malformed.
export function chatListEntry(value: unknown): ChatListEntry | null {
    if (typeof value !== 'object' || value === null) return null;
    const e = value as Partial<Record<keyof ChatList, unknown>>;
    const telegramId = positive(e.telegramId);
    const postedAt = positive(e.postedAt);
    const displayName = text(e.displayName);
    const chatTitle = text(e.chatTitle);
    const link = typeof e.link === 'string' ? parseListLink(e.link) : null;
    if (
        telegramId === null ||
        postedAt === null ||
        displayName === null ||
        chatTitle === null ||
        link === null ||
        typeof e.username !== 'string' ||
        !USERNAME.test(e.username) ||
        typeof e.postUrl !== 'string' ||
        !PUBLIC_POST.test(e.postUrl)
    )
        return null;
    return {
        telegramId,
        username: e.username,
        displayName,
        link,
        postUrl: e.postUrl,
        chatTitle,
        postedAt
    };
}

type Schedule = (
    cron: string,
    handler: () => unknown,
    options: { tz: string }
) => { stop(): unknown };

// Told when a load added lists for review, with how many.
type OnAdded = (added: number) => void;

export class ChatListLoader {
    private job: { stop(): unknown } | undefined;
    private running: Promise<void> | null = null;
    // Failed loads in a row since the last good one; a restart starts over.
    private failures = 0;

    constructor(
        private readonly store: Pick<ListStore, 'importFromChat'>,
        private readonly apiKey: string,
        private readonly onAdded: OnAdded,
        private readonly client = new ShopClient(new URL(CHAT_LISTS_URL).origin)
    ) {}

    // Loads at once, then hourly. Under `bun --hot`, Bun stops the job before each reload, so reloads don't pile
    // up loaders.
    start(
        schedule: Schedule = (cron, handler, options) =>
            Bun.cron(cron, handler, options)
    ) {
        this.job ??= schedule(CHAT_LISTS_CRON, () => this.load(), {
            tz: 'Europe/Kyiv'
        });
        void this.load();
    }

    stop() {
        this.job?.stop();
        this.job = undefined;
    }

    // One load; while one is going, its promise. Never rejects: the cron job doesn't wait for it.
    load(): Promise<void> {
        this.running ??= this.loadOnce().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    private async loadOnce() {
        let feed: unknown;
        try {
            feed = await this.client.fetchJson(
                this.client.url(new URL(CHAT_LISTS_URL).pathname),
                { headers: { 'X-API-Key': this.apiKey } }
            );
        } catch (err) {
            // the feed hides itself from a wrong key behind a 404
            if (
                err instanceof HttpError &&
                [401, 403, 404].includes(err.status)
            ) {
                this.failures++;
                logger.error('chat lists feed refused the key', { error: err });
            } else this.failed('chat lists feed failed', { error: err });
            return;
        }
        const lists = (feed as { lists?: unknown } | null)?.lists;
        if (!Array.isArray(lists)) {
            this.failed('chat lists feed malformed', { url: CHAT_LISTS_URL });
            return;
        }
        if (this.failures >= FAILURES_TO_ALERT)
            logger.info('chat lists feed back', { failures: this.failures });
        this.failures = 0;
        if (lists.length > MAX_CHAT_LISTS)
            logger.warn('chat lists feed too long', {
                lists: lists.length,
                kept: MAX_CHAT_LISTS
            });
        const entries = lists.slice(0, MAX_CHAT_LISTS).map(chatListEntry);
        const valid = entries.filter((e) => e !== null);
        const { outcomes, newUsers } = this.store.importFromChat(
            valid,
            MAX_LISTS_PER_USER
        );
        const counts: Partial<Record<ChatImportOutcome | 'invalid', number>> =
            {};
        if (valid.length < entries.length)
            counts.invalid = entries.length - valid.length;
        for (const outcome of outcomes)
            counts[outcome] = (counts[outcome] ?? 0) + 1;
        logger.info('chat lists loaded', {
            lists: entries.length,
            newUsers,
            ...counts
        });
        if (counts.added) this.onAdded(counts.added);
    }

    private failed(message: string, fields: Record<string, unknown>) {
        this.failures++;
        if (this.failures === FAILURES_TO_ALERT)
            logger.error('chat lists feed down', {
                failures: this.failures,
                ...fields
            });
        else logger.warn(message, { failures: this.failures, ...fields });
    }
}
