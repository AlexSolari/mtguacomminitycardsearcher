import type { CardStat } from '@/shared/stats';
import { CARDS, CLICKS, SEARCHES, plural } from '@/shared/i18n';
import type { StatsStore } from '@/server/stats/stats-store';
import { logger } from '@/server/observability/logger';
import { escapeHtml, type TelegramBot } from '@/server/telegram/telegram-bot';
import { KYIV_TZ } from '@/server/time/kyiv-time';

// The week's search statistics, sent to each moderator in Telegram every Monday morning (ADR 0016):
//
//   📊 Тиждень 7.12–14.12
//   120 пошуків, 64 карти, 31 перехід
//
//   🔥 Найпопулярніші
//   1. Sol Ring — 12 пошуків, 5 переходів
//   …
//
//   🚫 Немає в жодному магазині
//   1. Mox Diamond — 4 пошуки
//   …
//   [Відкрити статистику] → <site>/stats

// Mondays at 09:00, Kyiv time (Bun.cron in KYIV_TZ)
export const DIGEST_CRON = '0 9 * * 1';
const WEEK_MS = 7 * 24 * 60 * 60_000;
// Rows per list. Card names run to ~140 characters at most, so 2 × 10 rows stay under Telegram's 4096.
export const DIGEST_ROWS = 10;

const DAY_MONTH = new Intl.DateTimeFormat('uk', {
    timeZone: KYIV_TZ,
    day: 'numeric',
    month: 'numeric'
});

type Schedule = (
    cron: string,
    handler: () => unknown,
    options: { tz: string }
) => { stop(): unknown };

export type DigestConfig = {
    adminChatIds: number[]; // the moderators' Telegram ids, which are also their chats with the bot
    statsUrl: string; // /stats
};

const rows = (stats: CardStat[], line: (s: CardStat) => string): string[] =>
    stats.map((s, i) => `${i + 1}. ${escapeHtml(s.card)} — ${line(s)}`);

// The message for the week from `since` to `until`.
export function digestMessage(
    totals: { searches: number; cards: number; clicks: number },
    popular: CardStat[],
    unstocked: CardStat[],
    since: number,
    until: number
): string {
    const lines = [
        `📊 <b>Тиждень ${DAY_MONTH.format(since)}–${DAY_MONTH.format(until)}</b>`,
        `${plural(totals.searches, SEARCHES)}, ${plural(totals.cards, CARDS)}, ${plural(totals.clicks, CLICKS)}`
    ];
    if (popular.length === 0)
        return [...lines, '', 'Пошуків не було.'].join('\n');
    lines.push(
        '',
        '🔥 <b>Найпопулярніші</b>',
        ...rows(
            popular,
            (s) =>
                `${plural(s.searches, SEARCHES)}${s.clicks > 0 ? `, ${plural(s.clicks, CLICKS)}` : ''}`
        )
    );
    if (unstocked.length > 0)
        lines.push(
            '',
            '🚫 <b>Немає в жодному магазині</b>',
            ...rows(unstocked, (s) => plural(s.searches, SEARCHES))
        );
    return lines.join('\n');
}

export class WeeklyDigest {
    private job: { stop(): unknown } | undefined;

    constructor(
        private readonly stats: StatsStore,
        private readonly bot: Pick<TelegramBot, 'sendMessage'>,
        private readonly config: DigestConfig,
        private readonly now = () => Date.now()
    ) {}

    // Under `bun --hot`, Bun stops the job before each reload, so reloads don't pile up digests.
    start(
        schedule: Schedule = (cron, handler, options) =>
            Bun.cron(cron, handler, options)
    ) {
        this.job ??= schedule(DIGEST_CRON, () => this.send(), {
            tz: KYIV_TZ
        });
    }

    stop() {
        this.job?.stop();
        this.job = undefined;
    }

    // The last 7 days, to every moderator. Never rejects: a failure is logged.
    async send(): Promise<void> {
        try {
            const until = this.now();
            const since = until - WEEK_MS;
            const { popular, unstocked } = this.stats.tables(since);
            const text = digestMessage(
                this.stats.totals(since),
                popular.slice(0, DIGEST_ROWS),
                unstocked.slice(0, DIGEST_ROWS),
                since,
                until
            );
            const button = {
                text: 'Відкрити статистику',
                url: this.config.statsUrl
            };
            const sent = await Promise.allSettled(
                this.config.adminChatIds.map((chatId) =>
                    this.bot.sendMessage(chatId, text, button)
                )
            );
            // the moderators' Telegram ids stay out of the log, like every user's
            for (const result of sent)
                if (result.status === 'rejected')
                    logger.warn('weekly digest failed', {
                        error: result.reason
                    });
            logger.info('weekly digest sent', {
                sent: sent.filter((r) => r.status === 'fulfilled').length,
                failed: sent.filter((r) => r.status === 'rejected').length
            });
        } catch (error) {
            logger.error('weekly digest failed', { error });
        }
    }
}
