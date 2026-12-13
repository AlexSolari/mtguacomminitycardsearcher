import { beforeEach, describe, expect, test } from 'bun:test';
import type { CardStat } from '@/shared/stats';
import type { SearchResult } from '@/shared/search-result';
import { StatsStore } from '@/server/stats/stats-store';
import {
    DIGEST_CRON,
    DIGEST_ROWS,
    WeeklyDigest,
    digestMessage
} from '@/server/stats/weekly-digest';
import { KYIV_TZ } from '@/server/time/kyiv-time';
import { BLOCKED, fakeTelegram } from '../telegram/fake-telegram';
import { captureLogs } from '../capture-logs';
import { openTestDatabase } from '../test-database';

const { sent, bot } = fakeTelegram();
const logs = captureLogs();

const DAY = 24 * 60 * 60_000;
// Monday 2026-12-14, 09:00 in Kyiv (UTC+2)
const MONDAY = Date.UTC(2026, 11, 14, 7);
const STATS_URL = 'https://cards.example/admin?tab=stats';

const stat = (card: string, s: Partial<CardStat> = {}): CardStat => ({
    card,
    searches: 1,
    clicks: 0,
    lastAt: 0,
    shops: 0,
    traders: false,
    failed: false,
    minPrice: null,
    ...s
});
const found = (card: string): SearchResult => ({
    card,
    links: [],
    errors: []
});

describe('digestMessage', () => {
    test('the week, its totals, the most searched cards and the ones no shop had', () => {
        expect(
            digestMessage(
                { searches: 21, cards: 5, clicks: 3 },
                [
                    stat('Sol Ring', { searches: 12, clicks: 3 }),
                    stat('<Daze>', { searches: 2 })
                ],
                [stat('<Daze>', { searches: 2 })],
                MONDAY - 7 * DAY,
                MONDAY
            )
        ).toBe(
            [
                '📊 <b>Тиждень 07.12–14.12</b>',
                '21 пошук, 5 карт, 3 переходи',
                '',
                '🔥 <b>Найпопулярніші</b>',
                '1. Sol Ring — 12 пошуків, 3 переходи',
                '2. &lt;Daze&gt; — 2 пошуки',
                '',
                '🚫 <b>Немає в жодному магазині</b>',
                '1. &lt;Daze&gt; — 2 пошуки'
            ].join('\n')
        );
    });

    test('a quiet week says so', () => {
        expect(
            digestMessage(
                { searches: 0, cards: 0, clicks: 0 },
                [],
                [],
                MONDAY - 7 * DAY,
                MONDAY
            )
        ).toEndWith('0 пошуків, 0 карт, 0 переходів\n\nПошуків не було.');
    });

    test('the longest digest fits in a Telegram message', () => {
        const long = Array.from({ length: DIGEST_ROWS }, (_, i) =>
            stat(`${'W'.repeat(140)} ${i}`, { searches: 9999, clicks: 9999 })
        );
        const text = digestMessage(
            { searches: 99999, cards: 99999, clicks: 99999 },
            long,
            long,
            MONDAY - 7 * DAY,
            MONDAY
        );
        expect(text.length).toBeLessThan(4096);
    });
});

describe('WeeklyDigest', () => {
    let stats: StatsStore;
    let at: number;
    beforeEach(() => {
        at = MONDAY - 3 * DAY;
        stats = new StatsStore(openTestDatabase(), () => at);
    });

    test('sends the last 7 days to every moderator, with a button to the statistics', async () => {
        stats.recordSearch('a', found('Sol Ring'), true);
        at = MONDAY - 8 * DAY;
        stats.recordSearch('a', found('Opt'), true);
        await new WeeklyDigest(
            stats,
            bot(),
            { adminChatIds: [10, 11], statsUrl: STATS_URL },
            () => MONDAY
        ).send();
        expect(sent.map((m) => m.body.chat_id).sort()).toEqual([10, 11]);
        const { text, reply_markup } = sent[0]!.body as {
            text: string;
            reply_markup: unknown;
        };
        expect(text).toContain('1. Sol Ring — 1 пошук');
        expect(text).not.toContain('Opt');
        expect(reply_markup).toEqual({
            inline_keyboard: [[{ text: 'Відкрити статистику', url: STATS_URL }]]
        });
        expect(logs).toContainEqual(
            expect.objectContaining({
                message: 'weekly digest sent',
                sent: 2,
                failed: 0
            })
        );
    });

    test("a moderator the bot can't write to is logged, without their id, and the others still get it", async () => {
        await new WeeklyDigest(
            stats,
            bot(),
            { adminChatIds: [BLOCKED, 10], statsUrl: STATS_URL },
            () => MONDAY
        ).send();
        expect(sent).toHaveLength(2);
        expect(logs).toContainEqual(
            expect.objectContaining({
                level: 'warn',
                message: 'weekly digest failed'
            })
        );
        expect(logs).toContainEqual(
            expect.objectContaining({
                message: 'weekly digest sent',
                sent: 1,
                failed: 1
            })
        );
        expect(JSON.stringify(logs)).not.toContain(`"chat_id"`);
    });

    test('a failure reading the statistics is logged, not rejected', async () => {
        const broken = {
            totals: () => {
                throw new Error('disk gone');
            }
        } as unknown as StatsStore;
        await new WeeklyDigest(broken, bot(), {
            adminChatIds: [10],
            statsUrl: STATS_URL
        }).send();
        expect(sent).toEqual([]);
        expect(logs).toContainEqual(
            expect.objectContaining({
                level: 'error',
                message: 'weekly digest failed'
            })
        );
    });

    test('runs on Mondays at 09:00 Kyiv time, scheduled once however often it is started', async () => {
        expect(
            Bun.cron
                .parse(DIGEST_CRON, MONDAY - DAY, { tz: KYIV_TZ })!
                .getTime()
        ).toBe(MONDAY);

        const jobs: { cron: string; tz: string; run: () => unknown }[] = [];
        let stopped = 0;
        const digest = new WeeklyDigest(
            stats,
            bot(),
            { adminChatIds: [10], statsUrl: STATS_URL },
            () => MONDAY
        );
        const schedule = (
            cron: string,
            run: () => unknown,
            { tz }: { tz: string }
        ) => {
            jobs.push({ cron, tz, run });
            return { stop: () => stopped++ };
        };
        digest.start(schedule);
        digest.start(schedule);
        expect(jobs.map(({ cron, tz }) => ({ cron, tz }))).toEqual([
            { cron: DIGEST_CRON, tz: KYIV_TZ }
        ]);
        await jobs[0]!.run();
        expect(sent).toHaveLength(1);
        digest.stop();
        expect(stopped).toBe(1);

        digest.start(); // Bun.cron
        digest.stop();
    });
});
