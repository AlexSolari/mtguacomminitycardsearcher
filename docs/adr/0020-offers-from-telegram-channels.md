# 0020. Offers from public Telegram channels

Status: Accepted, 2026-12-17.

## Context

[t.me/mtg_tradepost](https://t.me/mtg_tradepost) is one seller's public channel: photos with a caption each, a card's name and a price in UAH (`4x Stormwing Entity` / `60 грн за все`). Its owner asked to be listed on the site, so consent is settled. The owner deletes a post once the card is sold.

ADR 0015's import doesn't fit it. That import needs a list link (MTGGoldfish, ManaBox, Moxfield) and a poster with a Telegram id and username who can sign in and take the list over. A channel has none of that: the posts come from the channel, there is no list, and each post is one card with its price.

The trade chats' bot reads the channel's public web preview, splits each caption into offers (`offers.ts` in the bot) and adds them to the feed the site already loads hourly (`offers` and `unclear` beside `lists`). The bot keeps a post's text; only posts it couldn't split ("unclear") leave it with their caption.

## Decisions

### 1. The feed replaces a channel's offers on each good load

_Since ADR 0022 the snapshot arrives by push and `ChatFeedIngest` replaces; it also refuses a snapshot that would wipe most of the stock. Read "load" as "snapshot"._

Unlike lists (ADR 0015 §3), which only accumulate, `ChatFeedIngest` (then `ChatListLoader`) replaces what channels offer: `ChannelStore.replaceAll` deletes and writes `channel_offers` and `channel_unclear` in one transaction. A post the owner deleted is missing from the feed, so its card leaves search at the next load, at most an hour later. A channel the feed no longer mentions has nothing on offer, so its rows go too.

What guards against a wrong wipe: replacement happens only after a good load (an outage fails before it, and removes nothing); a feed without `offers` and `unclear` (an older bot) replaces nothing; and a load whose card names Scryfall couldn't be asked about (`unavailable`) replaces nothing and tries again at the next load. The bot also leaves out posts older than 60 days (`BACKSTOP_DAYS`), which covers a sold card whose post was forgotten.

Where: `ChatFeedIngest.loadChannels`, `ChannelStore` in `src/server/lists/`.

### 2. Moderators approve a channel, not each offer

A channel seen for the first time is stored as `pending` and its offers stay out of search until a moderator approves it on `/admin` ("Канали"). Rejecting a channel deletes what it offers, and later loads keep nothing of it. Removal on the owner's request is the same: reject the channel.

Each offer is the channel owner's own post, so reviewing them one by one adds nothing over reviewing the channel. The new-channel notice is a `logger.info` for now; moderators find pending channels on the tab.

### 3. Card names are placed on the site

The bot sends the name as the post wrote it. The loader resolves the names through the shared `ScryfallNameResolver` (`resolveAll`: the local index first, then Scryfall, within the shared limits), and stores both Scryfall's front-face name and its full name, so search matches a double-faced card either way. A name nothing could place ("Мистик", a Ukrainian card name) becomes an unclear post with the reason `name-not-found` and the name as its caption.

A post has no scan of the card to show, so each distinct card is also given Scryfall's default image through `ListPrices` (the traders' lists' prices, cached 20 hours, within the shared collection client's limit). If Scryfall doesn't answer, the offers load without images and the next load tries again. A post's note ("Fresh unban") is kept in the table but isn't shown: the offer shows its price, the channel and the post's date.

### 4. Where a channel offer sits in the results

A channel offer is a seller's offer, so it stays `shop: 'traders'` (one searcher, `TraderListSearcher`, reads both stores): the shop filters, click and statistics paths and card watches treat it as they treat a trader's. What differs:

- It has its own group, "Канали" (`splitMatches().channels`, `OfferGroup 'channels'`), after the traders', sorted by the price it asks. Mixing it with the traders' group, sorted by Scryfall's USD price, would sort two unrelated kinds of price together.
- `price` stays `null` and the asking price is `askingUah`. The post's price is the seller's word, unconfirmed and possibly stale, so it never counts toward the best price or the totals, as for traders' offers.
- `seller.fromChannel` says where it came from, beside `fromChat`. `seller.name` and `username` are the channel's, `list` is the post, and the offer opens the post. `Seller.username` is the contact for traders, and a channel's contact is its post.
- The order planner's trader section leaves channel offers out for now: it plans by seller, and a channel's offers aren't a list to buy from.

### 5. A moderator can pick the card of an unclear post, and the pick stays

An unclear post (a lot of different cards, no name line, a name nothing could place) can be turned into an offer by a moderator on `/admin`: they type the card (Scryfall's autocomplete, asked from the browser, as the card images are), its quantity and its price per copy. A post whose name nothing could place already has its quantity, price and foil, which the form starts from. The server places the typed name through the same resolver as the feed's (a name it doesn't know is refused), looks up the image, and saves the pick in `channel_picks`, keyed by the post and its caption.

Every feed load replaces the unclear posts, so the pick can't be a column of theirs: it lives in its own table, which `replaceAll` doesn't empty. A pick stays as long as its post is still unclear with the same caption and, when the post says them, the same quantity, price and finish: `replaceAll` compares the new snapshot's with the last one's (not with the pick's, which the moderator may have changed on purpose). When the owner deletes the post (the card is sold), or edits it so its caption differs or the bot now reads it, the pick goes with it, because the moderator chose for what the post said then. A moderator can also take a pick back, and rejecting the channel removes them. A pick is offered in search like any offer of the channel, only while the channel is approved, and the tab lists the picked cards among the cards the channel offers now, marked as picked by hand.

Where: `ChannelStore.pick`, `unpick` and `replaceAll`'s last statement; `POST` and `DELETE /api/admin/channel-picks` in `channels-route.ts`; `channel-pick.tsx`.

### 6. Card watches don't see them yet

`WatchChecker` counts an offer by `shop === 'traders'` with `price !== null || traders`, and would announce channel offers to watchers without a limit. Channel offers are unconfirmed and a post may be sold already, so they are kept out of alerts until we know how often that happens.

## Consequences

- Posts' captions stay in the bot except unclear ones (`channel_unclear.caption`, at most 1000 characters, shown to moderators as text). ADR 0015's rule that chat text stays in the bot stays true for chats; this is a bounded exception for a channel that asked to be listed.
- The feed's `offers` are loaded with `MAX_CHANNEL_OFFERS` (2000) and `unclear` with `MAX_CHANNEL_UNCLEAR` (500); every field is validated like a list's entry, and a post's URL must belong to the entry's channel.
- A second channel is one line in the bot (`CHANNELS`); it appears on the tab as pending.
- A moderator picks one card per unclear post, not several; a lot of different cards stays out, or gets its most wanted card.
