// Re-downloads the shop pages the parser tests run against (tests/fixtures/).
// Run it when a shop changes its markup: `bun scripts/update-fixtures.ts`, then `bun test` shows what broke,
// and `bun test --update-snapshots` accepts the new output once the parsers are fixed.
// Requests go through ShopClient so they're spaced like the app's. CartOn, Nerdik, MTGin, Magic World and Crawlora
// (MTGGoldfish's lists) need their API keys (CARTON_API_KEY, NERDIK_API_KEY, MTGIN_API_KEY, MWSHOP_API_KEY,
// CRAWLORA_API_KEY in .env); without one, that fixture is left as it is.
import { mkdir } from 'node:fs/promises';
import { LIST_SOURCES } from '@/server/lists/list-link';
import { databasePath, openDatabase } from '@/server/db/database';
import { CrawloraClient } from '@/server/lists/crawlora-client';
import { manaboxProps } from '@/server/lists/parsers/manabox';
import { DECK_FIELD } from '@/server/lists/parsers/mtggoldfish';
import { jsonEnd } from '@/server/shops/citadel/citadel-parser';
import {
    cartonQuery,
    NEXT_PAGE_PRODUCTS
} from '@/server/shops/carton/carton-card-searcher';
import { manavaultSource } from '@/server/shops/manavault/manavault-card-searcher';
import {
    snapshotOffers,
    type MwsinglesOffer
} from '@/server/shops/mwsingles/mwsingles-parser';
import { ShopClient } from '@/server/outbound/shop-client';

const dir = new URL('../tests/fixtures/', import.meta.url);
await mkdir(dir, { recursive: true });

async function save(name: string, body: string) {
    await Bun.write(new URL(name, dir), body);
    console.log(`${name}  ${(body.length / 1024).toFixed(0)} KB`);
}
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n';
// keeps only `keys` of an object, so fixtures hold no fields (or personal data) the parsers don't read
const pick = (o: any, keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, o[k]]));

// Counterspell has many printings in most shops, so it exercises the multi-printing paths.
const CARD = 'Counterspell';

// CartOn's API answers only the fields the query asks for, and cartonQuery asks for no seller details.
// A next page (the larger kind) of one search, its alias saved as `products` for the parser test.
const cartonKey = process.env.CARTON_API_KEY;
if (cartonKey) {
    const carton = new ShopClient('https://carton.cards');
    const answer = await carton.fetchJson<any>(carton.url('/graphql'), {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${cartonKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(
            cartonQuery([
                { search: CARD, after: null, first: NEXT_PAGE_PRODUCTS }
            ])
        )
    });
    if (!answer?.data?.c0)
        throw new Error(`CartOn answered ${JSON.stringify(answer?.errors)}`);
    await save(
        'carton-search.json',
        json({ data: { products: answer.data.c0 } })
    );
} else
    console.warn('CARTON_API_KEY is not set, carton-search.json not updated');

// MTGin's API lists other sellers' offers too, so keep only the fields parseGin reads (no seller names).
const GIN_OFFER_FIELDS = [
    'name',
    'setName',
    'collectorNumber',
    'language',
    'finish',
    'condition',
    'signed',
    'quantity',
    'priceUah',
    'url',
    'imageUrl'
];
const ginKey = process.env.MTGIN_API_KEY;
if (ginKey) {
    const gin = new ShopClient('https://mtgin.kyiv.ua');
    const answer = await gin.fetchJson<{ results?: { offers?: any[] }[] }>(
        gin.url('/api/public/v1/search'),
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${ginKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ cards: [{ name: CARD }] })
        }
    );
    await save(
        'gin-search.json',
        json({
            results: (answer.results ?? []).map((r) => ({
                offers: (r.offers ?? []).map((o) =>
                    Object.fromEntries(GIN_OFFER_FIELDS.map((k) => [k, o[k]]))
                )
            }))
        })
    );
} else console.warn('MTGIN_API_KEY is not set, gin-search.json not updated');

// Mana Vault's price API. Its rows hold no seller data, but keep only what parseManavault reads anyway.
const MV_FIELDS = [
    'name',
    'setName',
    'number',
    'url',
    'image',
    'price',
    'fromPrice',
    'stock',
    'foil',
    'language',
    'condition',
    'artSeries',
    'etched',
    'altered',
    'signed'
];
const manavault = new ShopClient('https://manavaultstore.com');
// the batch endpoint the searcher uses, for one card: the fixture is that card's answer
const [mv] = (
    await manavault.fetchJson<any>(manavault.url('/api/v1/prices'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            cards: [CARD],
            source: manavaultSource(),
            offers: true
        })
    })
).answers;
await save(
    'manavault-search.json',
    json({
        match: mv.match,
        results: mv.results.map((r: any) => pick(r, MV_FIELDS))
    })
);

const apiKey = process.env.NERDIK_API_KEY;
if (apiKey) {
    const nerdik = new ShopClient('https://hub.nerdik.club');
    await save(
        'nerdik-batch.json',
        json(
            await nerdik.fetchJson(nerdik.url('/api/singles/search/batch'), {
                method: 'POST',
                headers: {
                    'X-API-Key': apiKey,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    game: 'mtg',
                    limit: 60,
                    cards: [{ name: CARD, quantity: 1 }]
                })
            })
        )
    );
} else console.warn('NERDIK_API_KEY is not set, nerdik-batch.json not updated');

// Kartoteka has few singles; Sol Ring is one it usually stocks.
const kartoteka = new ShopClient('https://kartoteka.in.ua');
await save(
    'kartoteka-search.html',
    await kartoteka.fetchHtml(kartoteka.url('/ua/search/', { q: 'Sol Ring' }))
);

// PayToWin has only a handful of live auctions; an empty query lists them all.
// Lots are posted by private people, so keep only the fields parsePaytowin reads: no seller or bidder names,
// cities or free-text descriptions in the repo.
const PAYTOWIN_FIELDS = [
    'id',
    'title',
    'status',
    'condition',
    'foil',
    'language',
    'starting_price_uah',
    'buy_now_uah',
    'current_high_uah',
    'bid_count',
    'end_time'
];
const paytowin = new ShopClient('https://api.paytowin.club');
const auctions = await paytowin.fetchJson<{ items?: any[] }>(
    paytowin.url('/auctions', { q: '', game: 'magic', limit: '50' })
);
await save(
    'paytowin-auctions.json',
    json({
        items: (auctions.items ?? []).map((a) => ({
            ...Object.fromEntries(PAYTOWIN_FIELDS.map((k) => [k, a[k]])),
            photos: (a.photos ?? []).slice(0, 1).map((p: any) => ({
                urls: { medium: p.urls?.medium, thumb: p.urls?.thumb }
            }))
        }))
    })
);

// Magic Swamp is a marketplace of private sellers with a small stock, so an empty search lists a page of
// everything. Keep only the fields parseMagicswamp reads: no seller names, ids, ratings, photos or descriptions.
const MAGICSWAMP_CARD_FIELDS = [
    'card_name',
    'set_name',
    'card_image_url',
    'game'
];
const MAGICSWAMP_OFFER_FIELDS = [
    'listing_id',
    'price',
    'currency',
    'condition',
    'is_foil',
    'foil_type',
    'quantity',
    'language'
];
const magicswamp = new ShopClient('https://magicswamp.com.ua');
const swamp = await magicswamp.fetchJson<{ data?: any[] }>(
    magicswamp.url('/api/listings/grouped/cards', {
        game: 'mtg',
        search: '',
        limit: '50'
    })
);
await save(
    'magicswamp-search.json',
    json({
        data: (swamp.data ?? []).map((c) => ({
            ...pick(c, MAGICSWAMP_CARD_FIELDS),
            sellers: (c.sellers ?? []).map((o: any) =>
                pick(o, MAGICSWAMP_OFFER_FIELDS)
            )
        }))
    })
);

// Citadel stocks few singles, so an empty search lists a page of everything. Its data sits in the page's
// Server Components payload (see shops/citadel/citadel-parser.ts); the items there also carry cart reservations, so the
// payload's `items` is cut down to the fields parseCitadel reads. The rendered markup holds no personal data.
const CITADEL_ITEM_FIELDS = [
    'scryfall_id',
    'name',
    'set_name',
    'variant',
    'foilType',
    'isFoil',
    'promo',
    'faces',
    'prices',
    'quantity',
    'availableQty',
    'lang',
    'condition'
];
const citadel = new ShopClient('https://citadel.kyiv.ua');
let citadelItems = 0;
const citadelPage = (
    await citadel.fetchHtml(citadel.url('/singles', { q: '' }))
).replace(
    /(self\.__next_f\.push\(\[1,)("(?:[^"\\]|\\.)*")(\]\))/g,
    (script, open: string, literal: string, close: string) => {
        const data: string = JSON.parse(literal);
        const at = data.indexOf('"items":[');
        if (at < 0) return script;
        const start = at + '"items":'.length;
        const end = jsonEnd(data, start);
        if (end < 0) throw new Error('Citadel: `items` spans several scripts');
        const items = JSON.parse(data.slice(start, end)).map((it: any) =>
            pick(it, CITADEL_ITEM_FIELDS)
        );
        citadelItems += items.length;
        const payload =
            data.slice(0, start) + JSON.stringify(items) + data.slice(end);
        // as Next.js writes it: no "<" that could close the script early
        return open + JSON.stringify(payload).replace(/</g, '\\u003c') + close;
    }
);
if (!citadelItems) throw new Error('Citadel: no items in the search page');
await save('citadel-search.html', citadelPage);

// Magic World's partner inventory, cut down to a sample: Counterspell, a double-faced card, and the first etched,
// foil and Russian offers. Only the fields parseMwsingles reads are kept; the feed has no customer data. The
// inventory allows 12 requests an hour per key, shared with the running server.
const MWSINGLES_OFFER_FIELDS = [
    'stock_id',
    'card_id',
    'printing_id',
    'game',
    'name',
    'is_token',
    'set_name',
    'collector_number',
    'language',
    'finish',
    'condition',
    'available_quantity',
    'price_minor',
    'currency',
    'image_url',
    'product_url'
];
const mwKey = process.env.MWSHOP_API_KEY;
if (mwKey) {
    const mwsingles = new ShopClient('https://mwsingles.com', {
        timeoutMs: 60_000
    });
    const offers = snapshotOffers(
        await mwsingles.fetchJson(mwsingles.url('/api/partner/v1/inventory'), {
            headers: { 'X-API-Key': mwKey }
        })
    );
    const dfc = offers.find((o) => o.name?.includes(' // '))?.name;
    const wanted: ((o: MwsinglesOffer) => boolean)[] = [
        (o) => o.finish === 'etched',
        (o) => o.finish === 'foil',
        (o) => o.language === 'ru'
    ];
    const sample = new Set([
        ...offers.filter((o) => o.name === CARD || o.name === dfc),
        ...wanted.flatMap((w) => offers.find(w) ?? [])
    ]);
    const kept = [...sample].map((o) => pick(o, MWSINGLES_OFFER_FIELDS));
    await save(
        'mwsingles-inventory.json',
        json({ schema_version: 1, offer_count: kept.length, offers: kept })
    );
} else
    console.warn(
        'MWSHOP_API_KEY is not set, mwsingles-inventory.json not updated'
    );

// Traders' lists (src/server/lists/): a public MTGGoldfish deck with printings, promos and foils, and a ManaBox
// sell list. Only the list itself is kept: Goldfish's deck field, and ManaBox's island cut down to the fields
// parseManabox reads (no store links, no owner details from the rest of the page).
const goldfish = new ShopClient(LIST_SOURCES.mtggoldfish.base);
const goldfishPage = LIST_SOURCES.mtggoldfish.page('6906342');
const deckField = (
    await goldfish.fetchHtml(
        goldfish.url(goldfishPage.path, goldfishPage.params)
    )
).match(DECK_FIELD)?.[0];
// behind a Cloudflare challenge since December 2026 (ADR 0019): kept as it is while the challenge answers
if (deckField) await save('mtggoldfish-proxies.html', deckField + '\n');
else
    console.warn(
        'MTGGoldfish: no deck field on the proxies page, mtggoldfish-proxies.html not updated'
    );

// The same deck through Crawlora's API, each row cut down to the fields parseCrawloraMtggoldfish reads. The call is
// counted against the plan's quota in the local database, like the app's.
const crawloraKey = process.env.CRAWLORA_API_KEY?.trim();
if (crawloraKey) {
    const crawlora = new CrawloraClient(
        crawloraKey,
        openDatabase(databasePath())
    );
    const answer = JSON.parse(await crawlora.mtggoldfishDeck('6906342'));
    if (!Array.isArray(answer?.data?.cards))
        throw new Error('Crawlora: no cards in the deck answer');
    await save(
        'crawlora-mtggoldfish-deck.json',
        json({
            code: answer.code,
            msg: answer.msg,
            data: {
                id: answer.data.id,
                cards: answer.data.cards.map((entry: any) => ({
                    ...pick(entry, ['quantity', 'section']),
                    card: pick(entry.card ?? {}, [
                        'card_id',
                        'name',
                        'set_code'
                    ])
                }))
            }
        })
    );
} else
    console.warn(
        'CRAWLORA_API_KEY is not set, crawlora-mtggoldfish-deck.json not updated'
    );

const MANABOX_CARD_FIELDS = [
    'name',
    'quantity',
    'variant',
    'setId',
    'collectorNumber'
];
const manabox = new ShopClient(LIST_SOURCES.manabox.base);
const deck = manaboxProps(
    await manabox.fetchHtml(
        manabox.url(LIST_SOURCES.manabox.page('Qsjv6XwMQ_SynKoo3V-epw').path)
    )
)?.deck;
if (!deck?.cards) throw new Error('ManaBox: no deck in the page');
// back into Astro's [type, value] pairs (0 = value, 1 = array), as the page has them
const astro = (v: unknown): unknown =>
    Array.isArray(v)
        ? [1, v.map(astro)]
        : [0, v && typeof v === 'object' ? astroObject(v) : v];
const astroObject = (o: object) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, astro(v)]));
const deckProps = astroObject({
    deck: {
        name: deck.name,
        editDate: deck.editDate,
        cards: deck.cards.map((c: any) => ({
            ...pick(c, MANABOX_CARD_FIELDS),
            pricing: { tcgplayer: { value: c.pricing?.tcgplayer?.value } },
            images: (c.images ?? [])
                .slice(0, 1)
                .map((i: any) => ({ imageUrlNormal: i.imageUrlNormal }))
        }))
    }
});
await save(
    'manabox-deck.html',
    `<astro-island uid="r1" component-export="Main" props="${JSON.stringify(
        deckProps
    )
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}" ssr client="load"></astro-island>\n`
);

// Public Moxfield decks, from the API the app reads (with the same stopgap User-Agent, see list-link.ts). Only the
// deck's name, edit date and boards are kept, and of each row the fields parseMoxfield reads: no owner, authors,
// description or anything else from the rest of the answer.
const MOXFIELD_CARD_FIELDS = ['name', 'set', 'cn', 'scryfall_id'];
const moxfieldSource = LIST_SOURCES.moxfield;
const moxfield = new ShopClient(moxfieldSource.base);
const moxRow = (r: any): any => ({
    ...pick(r, ['quantity', 'finish']),
    card: {
        ...pick(r.card, MOXFIELD_CARD_FIELDS),
        prices: pick(r.card.prices ?? {}, ['usd', 'usd_foil', 'usd_etched'])
    },
    // a card in several printings: their rows
    ...(r.printingData?.length && { printingData: r.printingData.map(moxRow) })
});
async function saveMoxfieldDeck(id: string, file: string) {
    const moxDeck = await moxfield.fetchJson<any>(
        moxfield.url(moxfieldSource.page(id).path),
        { headers: moxfieldSource.headers }
    );
    if (!moxDeck?.boards?.mainboard?.cards)
        throw new Error(`Moxfield: no mainboard in deck ${id}`);
    await save(
        file,
        json({
            name: moxDeck.name,
            lastUpdatedAtUtc: moxDeck.lastUpdatedAtUtc,
            boards: Object.fromEntries(
                Object.entries(moxDeck.boards).map(
                    ([key, b]: [string, any]) => [
                        key,
                        {
                            count: b.count,
                            cards: Object.fromEntries(
                                Object.entries(b.cards ?? {}).map(([id, r]) => [
                                    id,
                                    moxRow(r)
                                ])
                            )
                        }
                    ]
                )
            )
        })
    );
}
// a sell list with foil and non-foil rows, printings and a maybeboard
await saveMoxfieldDeck('oEWXWHM5eEGMmopExLWRCA', 'moxfield-deck.json');
// a deck with an etched card, for the third finish's name ("etched")
await saveMoxfieldDeck('SI2OQ-VZh02f_VtxkgC5Ug', 'moxfield-etched.json');
