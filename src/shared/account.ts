// What the account routes answer, and the limits both sides check. Shared between server and frontend — keep free of
// server-only imports.

export type CurrentUser = {
    username: string; // Telegram username, without the @
    displayName: string;
    photoUrl: string | null; // Telegram's link to their profile photo, if any
    admin: boolean; // may moderate lists
};

// How a user is named where their @username would go: a chat's poster may have none (ADR 0024), then their name.
export const telegramHandle = (u: {
    username: string | null;
    displayName: string;
}): string => (u.username !== null ? `@${u.username}` : u.displayName);

// GET /api/auth/me. `loginEnabled` is false when the server has no Telegram bot configured, so the page hides
// the sign-in button.
export type AuthState = {
    user: CurrentUser | null;
    loginEnabled: boolean;
};

// Why a sign-in failed: /lists?login=<reason>, where the callback sends the user back.
export type LoginFailure =
    | 'cancelled' // the user went back without signing in
    | 'expired' // the sign-in took too long, or was started in another browser
    | 'failed' // Telegram's answer didn't check out, or Telegram was unreachable
    | 'no-username' // the Telegram account has no username, so buyers couldn't contact it
    | 'banned'
    | 'busy'; // too many sign-ins from this address in a short time (SIGN_IN_BUCKETS)

export type ListSource = 'mtggoldfish' | 'manabox' | 'moxfield';

// Every list waits for a moderator; only approved ones are read and shown in search.
export type ListStatus = 'pending' | 'approved' | 'rejected';

export type MyList = {
    id: number;
    source: ListSource;
    url: string; // the list as people open it
    title: string | null; // the list's own name, once it has been read
    status: ListStatus;
    createdAt: number;
    fetchedAt: number | null; // its last successful refresh
    cardCount: number; // copies, from that refresh
    lastError: ListRefreshError | null;
    usdRate: number | null; // UAH per USD for this list's prices; null: the owner's default (MyLists.usdRate)
    post: ChatPost | null; // the chat post it was imported from (ADR 0015); null for a list its owner added
};

// A public Telegram chat's post that linked a list.
export type ChatPost = { url: string; chat: string };

// Why a list's last refresh failed. The cards from the refresh before stay in search meanwhile.
export type ListRefreshError =
    | 'not-found' // the source says there's no such list: deleted, or made private
    | 'unreadable' // the page doesn't have the list where it used to (the source changed its pages)
    | 'too-large' // more rows than a list may have (MAX_LIST_ROWS)
    | 'unavailable'; // the source or Scryfall didn't answer; tried again later

// POST /api/import-list {link}: the cards of a list on MTGGoldfish, ManaBox or Moxfield (the sources /lists takes),
// each once with its copies added up, for the search's card list. Anyone may ask; nothing is stored.
export type ImportedList = {
    title: string | null;
    cards: { name: string; count: number }[];
};

// Why POST /api/import-list failed: not a list link, too many imports from this client lately
// (LIST_IMPORT_BUCKETS), or the list couldn't be read.
export type ListImportError = 'invalid-link' | 'too-many' | ListRefreshError;

// GET /api/lists: the user's lists, newest first, and how many they may have.
// `usdRate`: the owner's default exchange rate, UAH per USD; null shows their prices in USD.
export type MyLists = { lists: MyList[]; max: number; usdRate: number | null };

// A seller's exchange rate, UAH per USD: the bounds catch gross typos (ADR 0008). The server refuses a rate outside
// them; /lists checks it before sending.
export const MIN_USD_RATE = 1;
export const MAX_USD_RATE = 1000;

// Why POST /api/lists/rate or PATCH /api/lists/:id refused a rate: not a number from MIN_USD_RATE to MAX_USD_RATE
// (or null).
export type RateError = 'invalid-rate';

// A moderator's search of users (GET /api/admin/sellers, /api/admin/watches): at most this many. A search that fills
// it may have more. Lists are searched within a tab, uncapped.
export const MAX_SEARCH_RESULTS = 50;

// The longest `next` sign-in takes (/api/auth/login?next=, see returnPage); longer, it returns to /lists. /watches
// with several cards to add keeps within it.
export const MAX_NEXT_LENGTH = 512;

// POST /api/lists {text}: every list linked in the text (one link, or a trader's Telegram post with several),
// added at once. `added` newest first, as in MyLists; `skipped`, the links it didn't add, in the message's order.
export type SubmittedLists = {
    added: MyList[];
    skipped: { url: string; reason: SkipReason }[];
};
export type SkipReason =
    | 'mine' // the user added it before
    | 'taken' // another user added it
    | 'too-many'; // the user reached `max` lists before this one

// Why POST /api/lists refused a text: there's no MTGGoldfish, ManaBox or Moxfield list link in it.
export type SubmitListError = 'no-links';

// POST /api/admin/refresh: the approved lists queued to be read again now (lists already queued aren't repeated).
export type ListsRefreshed = { refreshed: number[] };

// A user as moderators see them (GET /api/admin/sellers?q=…): every signed-up user, traders and buyers who only
// watch cards alike (UserStore.sellers).
export type ModeratedSeller = {
    id: number;
    username: string | null; // null: made from a chat post by a poster without one (ADR 0024)
    displayName: string;
    banned: boolean;
    admin: boolean; // a moderator: can't be banned
    usdRate: number | null; // their default exchange rate
    createdAt: number;
    lastLoginAt: number;
    joined: boolean; // false: made from a chat post, never signed in (ADR 0015)
    lists: Record<ListStatus, number>; // how many of their lists are in each state
    watches: number; // how many cards they watch
};

// A list in the moderation queue, with its owner (GET /api/admin/lists?status=…).
export type ModeratedList = MyList & {
    reviewedAt: number | null;
    expired: boolean; // from a chat, with no post in CHAT_LIST_DAYS: approved or not, it isn't in search
    owner: {
        id: number;
        username: string | null;
        displayName: string;
        banned: boolean;
        joined: boolean; // false: made from a chat post, never signed in
        usdRate: number | null; // their default exchange rate; the list's own (`usdRate`) wins over it
    };
};

// A list from a chat (ADR 0015) shows in search this many days after its latest post, unless its poster has signed in since.
export const CHAT_LIST_DAYS = 30;

// A public Telegram channel whose posts the chats' bot reads for single-card offers (ADR 0020). Moderators approve a
// channel as a whole; its offers show in search only while it's approved.
export type ChannelStatus = 'pending' | 'approved' | 'rejected';

// What an offer of a channel's post asks, as far as a post says.
export const MAX_CHANNEL_QUANTITY = 999;
export const MAX_CHANNEL_PRICE = 1_000_000; // UAH

// A card a moderator chose for an unclear post, with what it's offered at.
export type PickedCard = {
    card: string; // Scryfall's name
    quantity: number;
    priceUah: number; // per copy
    foil: boolean;
};

// A post of the channel the bot couldn't split into offers. A moderator may pick the card it offers (`pick`), which
// later loads keep for as long as the post stays unclear; `suggestion` is what the post said of its price, when it did.
export type UnclearPost = {
    post: string; // https://t.me/<channel>/<id>
    caption: string;
    reason: string; // the bot's: mixed-lot, no-name-line, several-prices; ours: name-not-found
    postedAt: number;
    suggestion: Omit<PickedCard, 'card'> | null;
    pick: PickedCard | null;
};

// A card a channel offers now, as moderators see it: the bot's reading of a post, or a moderator's pick (`manual`).
export type ChannelCard = PickedCard & {
    post: string;
    image: string | null;
    postedAt: number;
    manual: boolean;
};

// POST /api/admin/channel-picks: the card for an unclear post (named by its post and caption), saved.
export type PickRequest = PickedCard & { post: string; caption: string };
export type PickError =
    | 'unknown-card' // Scryfall doesn't know the name (422)
    | 'unavailable' // Scryfall couldn't be asked just now (503)
    | 'invalid' // a field that isn't one (400)
    | 'no-post'; // the post isn't unclear any more (404)

// GET /api/admin/channels
export type ModeratedChannel = {
    username: string;
    title: string;
    status: ChannelStatus;
    firstSeenAt: number;
    reviewedAt: number | null;
    offers: number; // cards offered now
    cards: ChannelCard[]; // the newest few of them
    unclear: UnclearPost[]; // the newest few
    unclearCount: number; // posts still unclear: a picked one isn't
};
