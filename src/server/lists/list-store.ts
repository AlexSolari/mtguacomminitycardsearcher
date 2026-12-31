import type { Database } from 'bun:sqlite';
import {
    CHAT_LIST_DAYS,
    type ListRefreshError,
    type ListStatus
} from '@/shared/account';
import { normalize } from '@/shared/matching';
import type { Finish, ListCard, ParsedList } from '@/server/lists/list-card';
import type { ListLink, ListSource } from '@/server/lists/list-link';

export type { ListStatus };

export type TraderList = {
    id: number;
    userId: number;
    source: ListSource;
    ref: string;
    title: string | null;
    status: ListStatus;
    createdAt: number;
    reviewedAt: number | null;
    editedAt: number | null;
    fetchedAt: number | null;
    nextFetchAt: number | null;
    lastError: ListRefreshError | null;
    failures: number;
    cardCount: number;
    usdRate: number | null; // UAH per USD for this list, over its owner's (UserStore.usdRate)
    postUrl: string | null; // the chat post it was imported from (ADR 0015); null for a list its owner added
    chatTitle: string | null;
    postedAt: number | null; // that chat's latest post linking it
};

export type ReviewedList = TraderList & {
    username: string | null; // null: made from a chat post by a poster without one (ADR 0024)
    displayName: string;
    banned: boolean;
    joined: boolean; // false: the owner was made from a chat post and hasn't signed in
    ownerUsdRate: number | null; // the owner's default exchange rate (UserStore.usdRate)
};

export type StoredCard = ListCard & {
    approxPrice?: boolean; // the price is for the card or its set, not necessarily the seller's printing
};

export type ListOffer = {
    listId: number;
    source: ListSource;
    ref: string;
    title: string | null;
    fetchedAt: number;
    username: string | null;
    displayName: string;
    name: string;
    quantity: number;
    finish: Finish;
    set: string | null;
    collectorNumber: string | null;
    variant: string | null;
    image: string | null;
    usd: number | null;
    approxPrice: boolean;
    usdRate: number | null; // the list's rate, else its owner's
    postUrl: string | null;
    chatTitle: string | null;
    joined: boolean; // the owner has signed in
};

// A list posted in a Telegram chat, to import (ChatFeedIngest, ADR 0015, 0024).
export type ChatListEntry = {
    telegramId: number;
    username: string | null;
    displayName: string;
    link: ListLink;
    postUrl: string;
    chatTitle: string;
    postedAt: number;
};

// What became of each imported entry, in order: added for review, posted again (its post moved on), or skipped.
export type ChatImportOutcome =
    | 'added'
    | 'reposted'
    | 'deleted' // the poster deleted it, and hasn't posted it since
    | 'opted-out' // the poster asked to be removed
    | 'banned'
    | 'taken' // another user has this list
    | 'too-many' // the poster has as many lists as a user may
    | 'expired'; // new here, but its post is too old for it to be live

const DAY_MS = 24 * 60 * 60_000;

// Whether a list is live: its owner has signed in, or it was posted in a chat in the last CHAT_LIST_DAYS (ADR 0015).
// `?` is the cutoff (chatCutoff); the query must join users.
const LIVE = '(users.joined_at IS NOT NULL OR lists.posted_at > ?)';
const chatCutoff = (now: number) => now - CHAT_LIST_DAYS * DAY_MS;
// The same for a list already read.
export const isLive = (
    list: Pick<ReviewedList, 'joined' | 'postedAt'>,
    now: number
) => list.joined || (list.postedAt ?? 0) > chatCutoff(now);

const LIST_COLUMNS = `
    lists.id, lists.user_id AS userId, lists.source, lists.ref, lists.title, lists.status,
    lists.created_at AS createdAt, lists.reviewed_at AS reviewedAt, lists.edited_at AS editedAt,
    lists.fetched_at AS fetchedAt, lists.next_fetch_at AS nextFetchAt, lists.last_error AS lastError,
    lists.failures, lists.card_count AS cardCount, lists.usd_rate AS usdRate, lists.post_url AS postUrl,
    lists.chat_title AS chatTitle, lists.posted_at AS postedAt`;

// Traders' lists and the cards read from them. Only approved lists of users who aren't banned reach search or the
// refresh job; pending and rejected ones are never fetched.
export class ListStore {
    constructor(private readonly db: Database) {}

    // A new list waits for review. null when this list was submitted before, by anyone (ADR 0008).
    submit(
        userId: number,
        link: ListLink,
        now = Date.now()
    ): TraderList | null {
        return this.db
            .query<TraderList, [number, string, string, number]>(
                `INSERT INTO lists (user_id, source, ref, created_at) VALUES (?, ?, ?, ?)
                 ON CONFLICT (source, ref) DO NOTHING
                 RETURNING ${LIST_COLUMNS}`
            )
            .get(userId, link.source, link.ref, now);
    }

    get(id: number): TraderList | null {
        return this.db
            .query<TraderList, [number]>(
                `SELECT ${LIST_COLUMNS} FROM lists WHERE id = ?`
            )
            .get(id);
    }

    ofUser(userId: number): TraderList[] {
        return this.db
            .query<TraderList, [number]>(
                `SELECT ${LIST_COLUMNS} FROM lists WHERE user_id = ? ORDER BY created_at DESC, id DESC`
            )
            .all(userId);
    }

    // Only the owner can delete a list. The deletion is remembered, so an old post doesn't bring the list back
    // (importFromChat). Adding it by hand needn't clear that: it only matters while there's no such list, and
    // deleting the list again moves its time on.
    remove(id: number, userId: number, now = Date.now()): boolean {
        return this.db.transaction(() => {
            const list = this.db
                .query<{ source: string; ref: string }, [number, number]>(
                    'DELETE FROM lists WHERE id = ? AND user_id = ? RETURNING source, ref'
                )
                .get(id, userId);
            if (!list) return false;
            this.db.run(
                `INSERT INTO deleted_lists (user_id, source, ref, deleted_at) VALUES (?, ?, ?, ?)
                 ON CONFLICT DO UPDATE SET deleted_at = excluded.deleted_at`,
                [userId, list.source, list.ref, now]
            );
            return true;
        })();
    }

    // The owner's rate for one list (null: back to their own default). Only the owner can set it.
    setUsdRate(id: number, userId: number, rate: number | null): boolean {
        return (
            this.db.run(
                'UPDATE lists SET usd_rate = ? WHERE id = ? AND user_id = ?',
                [rate, id, userId]
            ).changes > 0
        );
    }

    // Lists in one state, oldest first: the moderation queue is `withStatus('pending')`.
    withStatus(status: ListStatus): ReviewedList[] {
        return this.db
            .query<
                Omit<ReviewedList, 'banned' | 'joined'> & {
                    banned: number;
                    joined: number;
                },
                [ListStatus]
            >(
                `SELECT ${LIST_COLUMNS}, users.username, users.display_name AS displayName, users.banned,
                        users.usd_rate AS ownerUsdRate, users.joined_at IS NOT NULL AS joined
                 FROM lists JOIN users ON users.id = lists.user_id
                 WHERE lists.status = ? ORDER BY lists.created_at, lists.id`
            )
            .all(status)
            .map((l) => ({
                ...l,
                banned: l.banned === 1,
                joined: l.joined === 1
            }));
    }

    // Approving makes the list due at once, so it's read right away; later refreshes follow the daily schedule.
    // Rejecting takes it off the schedule, and out of search if it was approved before.
    review(id: number, status: 'approved' | 'rejected', now = Date.now()) {
        return (
            this.db.run(
                `UPDATE lists SET status = ?, reviewed_at = ?, next_fetch_at = ?, failures = 0 WHERE id = ?`,
                [status, now, status === 'approved' ? now : null, id]
            ).changes > 0
        );
    }

    // A moderator's "refresh now": makes approved lists (`ids`, or all of them) due at once, and returns them, for
    // the refresher to read. That includes lists already due but not read: an approval's read lost to a restart, or
    // a list whose owner was unbanned in the day. A list already overdue keeps its time, so it stays first in line.
    // A second click doesn't read a list twice: the refresher checks each is still due just before reading it
    // (dueList), and a read, or a failed one, moves it on. Banned users' lists wait until the ban is lifted, and lists
    // from a chat that are no longer live (LIVE) aren't read.
    refreshNow(ids: number[] | 'all', now = Date.now()): number[] {
        if (ids !== 'all' && ids.length === 0) return [];
        const only =
            ids === 'all' ? '' : `AND id IN (${ids.map(() => '?').join(', ')})`;
        return this.db
            .query<{ id: number }, number[]>(
                `UPDATE lists SET next_fetch_at = MIN(COALESCE(next_fetch_at, ?), ?)
                 WHERE status = 'approved' ${only}
                   AND user_id NOT IN (SELECT id FROM users WHERE banned = 1)
                   AND (posted_at > ? OR user_id IN (SELECT id FROM users WHERE joined_at IS NOT NULL))
                 RETURNING id`
            )
            .all(now, now, ...(ids === 'all' ? [] : ids), chatCutoff(now))
            .map((r) => r.id)
            .sort((a, b) => a - b);
    }

    // One list, if it's approved, due, live and its owner isn't banned: what an approval or a moderator's refresh
    // reads.
    dueList(id: number, now = Date.now()): TraderList | null {
        return this.db
            .query<TraderList, [number, number, number]>(
                `SELECT ${LIST_COLUMNS} FROM lists JOIN users ON users.id = lists.user_id
                 WHERE lists.id = ? AND lists.status = 'approved' AND lists.next_fetch_at <= ? AND users.banned = 0
                   AND ${LIVE}`
            )
            .get(id, now, chatCutoff(now));
    }

    // Approved lists whose refresh is due, most overdue first, leaving out `except` (the ones a pass has read).
    // Banned users' lists wait until the ban is lifted; lists from a chat that are no longer live aren't read.
    due(now = Date.now(), limit = 10, except: number[] = []): TraderList[] {
        return this.db
            .query<TraderList, [number, number, string, number]>(
                `SELECT ${LIST_COLUMNS} FROM lists JOIN users ON users.id = lists.user_id
                 WHERE lists.status = 'approved' AND lists.next_fetch_at <= ? AND users.banned = 0 AND ${LIVE}
                   AND lists.id NOT IN (SELECT value FROM json_each(?))
                 ORDER BY lists.next_fetch_at, lists.id LIMIT ?`
            )
            .all(now, chatCutoff(now), JSON.stringify(except), limit);
    }

    saveCards(
        id: number,
        list: Omit<ParsedList, 'cards'> & { cards: StoredCard[] },
        now: number,
        nextFetchAt: number
    ) {
        const insert = this.db.query(
            `INSERT INTO list_cards (list_id, name, name_key, quantity, finish, set_code, collector_number,
                                     variant, scryfall_id, image, usd, approx_price)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        this.db.transaction(() => {
            this.db.run('DELETE FROM list_cards WHERE list_id = ?', [id]);
            for (const c of list.cards)
                insert.run(
                    id,
                    c.name,
                    normalize(c.name),
                    c.quantity,
                    c.finish,
                    c.set ?? null,
                    c.collectorNumber ?? null,
                    c.variant ?? null,
                    c.scryfallId ?? null,
                    c.image ?? null,
                    c.usd ?? null,
                    c.approxPrice ? 1 : 0
                );
            this.db.run(
                `UPDATE lists SET title = ?, edited_at = ?, fetched_at = ?, next_fetch_at = ?, last_error = NULL,
                                  failures = 0, card_count = ?
                 WHERE id = ?`,
                [
                    list.title ?? null,
                    list.editedAt ?? null,
                    now,
                    nextFetchAt,
                    list.cards.reduce((n, c) => n + c.quantity, 0),
                    id
                ]
            );
        })();
    }

    // A failed refresh keeps the cards from the last good one; the caller backs off through `nextFetchAt`.
    saveFailure(id: number, error: ListRefreshError, nextFetchAt: number) {
        this.db.run(
            `UPDATE lists SET last_error = ?, failures = failures + 1, next_fetch_at = ? WHERE id = ?`,
            [error, nextFetchAt, id]
        );
    }

    // What the traders' lists have of a card. `card` and `fullName` as the searchers get them (CardSearcher):
    // a list may name a double-faced card by its front face or by both. Lists from a chat show only while live.
    offers(card: string, fullName = card, now = Date.now()): ListOffer[] {
        const rows = this.db
            .query<
                Omit<ListOffer, 'approxPrice' | 'joined'> & {
                    approxPrice: number;
                    joined: number;
                },
                [string, string, number]
            >(
                `SELECT lists.id AS listId, lists.source, lists.ref, lists.title, lists.fetched_at AS fetchedAt,
                        users.username, users.display_name AS displayName,
                        c.name, c.quantity, c.finish, c.set_code AS "set", c.collector_number AS collectorNumber,
                        c.variant, c.image, c.usd, c.approx_price AS approxPrice,
                        COALESCE(lists.usd_rate, users.usd_rate) AS usdRate,
                        lists.post_url AS postUrl, lists.chat_title AS chatTitle,
                        users.joined_at IS NOT NULL AS joined
                 FROM list_cards c
                     JOIN lists ON lists.id = c.list_id
                     JOIN users ON users.id = lists.user_id
                 WHERE c.name_key IN (?, ?) AND lists.status = 'approved' AND users.banned = 0 AND ${LIVE}
                 ORDER BY c.usd IS NULL, c.usd, lists.id`
            )
            .all(normalize(card), normalize(fullName), chatCutoff(now));
        return rows.map((r) => ({
            ...r,
            approxPrice: r.approxPrice === 1,
            joined: r.joined === 1
        }));
    }

    // Lists posted in Telegram chats (ADR 0015, 0024), in one transaction. A poster we don't know becomes a user who
    // hasn't signed in (joined_at null), so signing in later makes their lists theirs. A poster who has signed in gets
    // their new lists added too (ADR 0025). A new list waits for review like any other; one this poster has already
    // is posted again, and its latest post kept, unless they added it themselves. Posters who opted out or are banned
    // are skipped, as are lists someone else has, lists past `maxLists`, lists the poster deleted and hasn't posted
    // since, and new ones that wouldn't be live (LIVE): approving them would do nothing.
    // `revived`: approved lists that had expired until now, made due. Their cards are as old, so they're to be read at
    // once.
    importFromChat(
        entries: ChatListEntry[],
        maxLists: number,
        now = Date.now()
    ): { outcomes: ChatImportOutcome[]; newUsers: number; revived: number[] } {
        const optedOut = this.db.query<unknown, [number]>(
            'SELECT 1 FROM import_optouts WHERE telegram_id = ?'
        );
        const findUser = this.db.query<
            { id: number; joined: number; banned: number },
            [number]
        >(
            'SELECT id, joined_at IS NOT NULL AS joined, banned FROM users WHERE telegram_id = ?'
        );
        const addUser = this.db.query<
            { id: number },
            [number, string | null, string, number, number]
        >(
            `INSERT INTO users (telegram_id, username, display_name, created_at, last_login_at)
             VALUES (?, ?, ?, ?, ?) RETURNING id`
        );
        const findList = this.db.query<
            Pick<TraderList, 'id' | 'userId' | 'status' | 'postedAt'>,
            [string, string]
        >(
            'SELECT id, user_id AS userId, status, posted_at AS postedAt FROM lists WHERE source = ? AND ref = ?'
        );
        const deletedSince = this.db.query<
            unknown,
            [number, string, string, number]
        >(
            'SELECT 1 FROM deleted_lists WHERE user_id = ? AND source = ? AND ref = ? AND deleted_at >= ?'
        );
        const countLists = this.db.query<{ n: number }, [number]>(
            'SELECT COUNT(*) AS n FROM lists WHERE user_id = ?'
        );
        // each poster's name on their latest post, since they may have changed it, and the username last known: a post
        // the bot has none for doesn't say they dropped it
        const names = new Map<
            number,
            Pick<ChatListEntry, 'username' | 'displayName'>
        >();
        for (const e of entries.toSorted((a, b) => a.postedAt - b.postedAt))
            names.set(e.telegramId, {
                username:
                    e.username ?? names.get(e.telegramId)?.username ?? null,
                displayName: e.displayName
            });
        let newUsers = 0;
        const revived: number[] = [];
        const importOne = (e: ChatListEntry): ChatImportOutcome => {
            if (optedOut.get(e.telegramId)) return 'opted-out';
            let user = findUser.get(e.telegramId);
            if (user?.banned) return 'banned';
            const list = findList.get(e.link.source, e.link.ref);
            const joined = !!user?.joined;
            if (!list && !isLive({ joined, postedAt: e.postedAt }, now))
                return 'expired';
            const { username, displayName } = names.get(e.telegramId)!;
            // a username the bot doesn't know keeps ours; one who has signed in keeps the name their sign-in gave
            if (user && !user.joined)
                this.db.run(
                    'UPDATE users SET username = coalesce(?, username), display_name = ? WHERE id = ?',
                    [username, displayName, user.id]
                );
            else if (!user) {
                const { id } = addUser.get(
                    e.telegramId,
                    username,
                    displayName,
                    now,
                    now
                )!;
                user = { id, joined: 0, banned: 0 };
                newUsers++;
            }
            if (list) {
                if (list.userId !== user.id) return 'taken';
                // a list its owner added on /lists (no post) stays theirs, not a chat's (ADR 0025)
                this.db.run(
                    `UPDATE lists SET post_url = ?, chat_title = ?, posted_at = ?
                     WHERE id = ? AND posted_at < ?`,
                    [e.postUrl, e.chatTitle, e.postedAt, list.id, e.postedAt]
                );
                if (
                    list.status === 'approved' &&
                    !isLive({ joined, postedAt: list.postedAt }, now) &&
                    isLive({ joined, postedAt: e.postedAt }, now)
                ) {
                    this.db.run(
                        'UPDATE lists SET next_fetch_at = ? WHERE id = ?',
                        [now, list.id]
                    );
                    revived.push(list.id);
                }
                return 'reposted';
            }
            if (
                deletedSince.get(user.id, e.link.source, e.link.ref, e.postedAt)
            )
                return 'deleted';
            if (countLists.get(user.id)!.n >= maxLists) return 'too-many';
            this.db.run(
                `INSERT INTO lists (user_id, source, ref, created_at, post_url, chat_title, posted_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    user.id,
                    e.link.source,
                    e.link.ref,
                    now,
                    e.postUrl,
                    e.chatTitle,
                    e.postedAt
                ]
            );
            return 'added';
        };
        const outcomes = this.db.transaction(() => entries.map(importOne))();
        return { outcomes, newUsers, revived };
    }
}
