import { LISTS, plural } from '@/shared/i18n';
import type { TraderList } from '@/server/lists/list-store';
import type { User } from '@/server/auth/user-store';
import { LIST_SOURCES } from '@/server/lists/list-link';
import { logger } from '@/server/observability/logger';
import { escapeHtml, type TelegramBot } from '@/server/telegram/telegram-bot';

// Tells the moderators, in Telegram, when a trader submits lists for review. Each moderator presses Start in the bot
// once; until then their messages fail with a 403, which is logged.
//
//   📋 Нові списки на перевірку: 2
//   @trader (Іван)
//   • ManaBox: https://manabox.app/decks/…
//   • Moxfield: https://moxfield.com/decks/…
//   Усього на перевірці: 5
//   [Відкрити модерацію] → <site>/admin

export type AdminNotifierConfig = {
    adminChatIds: number[]; // the moderators' Telegram ids, which are also their chats with the bot
    adminUrl: string;
};

export function adminNotifierConfig(
    admins: Set<number>,
    publicOrigin: string
): AdminNotifierConfig | null {
    if (admins.size === 0) return null;
    return {
        adminChatIds: [...admins],
        adminUrl: new URL('/admin', publicOrigin).href
    };
}

// After a message about a trader's lists, the next about theirs waits this long, with what they submit meanwhile
// (ADR 0008).
export const COOLDOWN_MS = 10 * 60_000;
// The most lists one message links; the rest are counted. Telegram's limit is 4096 characters (ADR 0008).
export const MAX_ROWS = 20;

// The message about `lists` (and `more` not linked), just submitted by `user`; `pending` is the whole queue, these
// included.
export function submittedMessage(
    user: Pick<User, 'username' | 'displayName'>,
    lists: Pick<TraderList, 'source' | 'ref'>[],
    pending: number,
    more = 0
): string {
    const rows = lists.map((l) => {
        const { label, link } = LIST_SOURCES[l.source];
        return `• ${escapeHtml(label)}: ${escapeHtml(link(l.ref))}`;
    });
    if (more > 0) rows.push(`• і ще ${plural(more, LISTS)}`);
    const name = user.displayName.trim();
    return [
        `📋 <b>Нові списки на перевірку: ${lists.length + more}</b>`,
        '',
        `@${escapeHtml(user.username)}${name ? ` (${escapeHtml(name)})` : ''}`,
        ...rows,
        '',
        `Усього на перевірці: ${plural(pending, LISTS)}`
    ].join('\n');
}

// The message about lists the chat lists' feed added (ChatFeedIngest, ADR 0015): a snapshot adds a few at most, from
// posters who haven't signed in, so it's one message without the lists.
export function chatListsMessage(added: number, pending: number): string {
    return [
        `💬 <b>Нові списки з чатів на перевірку: ${added}</b>`,
        '',
        `Усього на перевірці: ${plural(pending, LISTS)}`
    ].join('\n');
}

type Held = { user: User; lists: TraderList[]; more: number; pending: number };

// Runs `run` after `ms`, without keeping the process alive for it; a parameter for tests. A one-off timer, so a
// `bun --hot` reload is harmless: one left from before it just sends what it held.
type Defer = (run: () => void, ms: number) => void;
const unrefTimeout: Defer = (run, ms) => void setTimeout(run, ms).unref();

export class AdminNotifier {
    constructor(
        private readonly config: AdminNotifierConfig,
        private readonly bot: TelegramBot,
        private readonly defer: Defer = unrefTimeout
    ) {}

    // Per trader in their cooldown (see COOLDOWN_MS): the lists held for its end, or null while there are none.
    private readonly cooling = new Map<number, Held | null>();
    // The sends cooldowns' ends started and that haven't finished, for idle().
    private readonly sending = new Set<Promise<void>>();

    // Resolves once every message a cooldown's end started has been sent or has failed.
    async idle(): Promise<void> {
        while (this.sending.size > 0) await Promise.all(this.sending);
    }

    // Tells every moderator, at once or when the trader's cooldown ends. Never throws: a trader's submission doesn't
    // depend on it.
    async listsSubmitted(
        user: User,
        lists: TraderList[],
        pending: number,
        more = 0
    ): Promise<void> {
        if (lists.length === 0) return;
        if (this.cooling.has(user.id)) {
            this.hold(user, lists, pending);
            return;
        }
        this.cooling.set(user.id, null);
        this.defer(() => {
            const sending = this.cooled(user.id);
            this.sending.add(sending);
            void sending.finally(() => this.sending.delete(sending));
        }, COOLDOWN_MS);
        await this.send(user, lists, pending, more);
    }

    private hold(user: User, lists: TraderList[], pending: number) {
        const held = this.cooling.get(user.id) ?? {
            user,
            lists: [],
            more: 0,
            pending
        };
        // only the first MAX_ROWS are kept, so a script looping can't grow it
        const room = Math.max(0, MAX_ROWS - held.lists.length);
        held.lists.push(...lists.slice(0, room));
        held.more += Math.max(0, lists.length - room);
        // the latest: the queue's size, and the trader's name, as they are now
        held.pending = pending;
        held.user = user;
        this.cooling.set(user.id, held);
        logger.info('admin notification held', {
            user: user.id,
            lists: held.lists.length + held.more
        });
    }

    // The cooldown is over: what was held goes now, which starts the next one.
    private async cooled(userId: number) {
        const held = this.cooling.get(userId);
        this.cooling.delete(userId);
        if (held)
            await this.listsSubmitted(
                held.user,
                held.lists,
                held.pending,
                held.more
            );
    }

    // Tells every moderator about lists the chat lists' feed added. Never throws, like listsSubmitted.
    async chatListsAdded(added: number, pending: number): Promise<void> {
        const sent = await this.sendAll(chatListsMessage(added, pending));
        for (const result of sent)
            if (result.status === 'rejected')
                logger.warn('admin notification failed', {
                    error: result.reason
                });
        logger.info('admins notified of chat lists', {
            lists: added,
            sent: sent.filter((r) => r.status === 'fulfilled').length,
            failed: sent.filter((r) => r.status === 'rejected').length
        });
    }

    private sendAll(text: string) {
        const button = {
            text: 'Відкрити модерацію',
            url: this.config.adminUrl
        };
        return Promise.allSettled(
            this.config.adminChatIds.map((chatId) =>
                this.bot.sendMessage(chatId, text, button)
            )
        );
    }

    private async send(
        user: User,
        lists: TraderList[],
        pending: number,
        more: number
    ) {
        const sent = await this.sendAll(
            submittedMessage(user, lists, pending, more)
        );
        // the moderators' Telegram ids stay out of the log, like every user's
        for (const result of sent)
            if (result.status === 'rejected')
                logger.warn('admin notification failed', {
                    user: user.id,
                    error: result.reason
                });
        logger.info('admins notified', {
            user: user.id,
            lists: lists.length + more,
            sent: sent.filter((r) => r.status === 'fulfilled').length,
            failed: sent.filter((r) => r.status === 'rejected').length
        });
    }
}
