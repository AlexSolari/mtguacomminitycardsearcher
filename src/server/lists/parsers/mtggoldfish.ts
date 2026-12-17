import { decodeEntities } from '@/server/shops/parse-helpers';
import {
    mergeRows,
    type Finish,
    type ListCard,
    type ParsedList
} from '@/server/lists/list-card';

// mtggoldfish.com/proxies/new?id=<deck>: the proxy printer, prefilled with the deck. The deck's own pages
// (/deck/<id>, /deck/download/<id>) are behind a Cloudflare challenge, and since December 2026 this one is too: with a
// key, lists are read through Crawlora instead (parsers/crawlora-mtggoldfish.ts, ADR 0019). One line per printing:
//
//   <textarea name="deck" id="deck" class="form-control deck-pricer-deck-input">
//   1 Sacred Foundry &lt;retro&gt; [RVR]     ← treatment in <…>, set in […]
//   2 Boseiju, Who Endures [NEO]
//   1 Lotus Bloom [PRM-PRE] (F)              ← (F): foil; PRM-…: Goldfish's promo groups, not real set codes
//   3 Cauldron Familiar &lt;Store Championship&gt; [PRM-MSC]   ← a promo's <…> names it within the group
//   1 Gaea&#39;s Will &lt;retro&gt; [MH2] (FE)  ← (FE): foil-etched
//   1 Anger                                  ← a deck built without printings has neither
//   sideboard                                ← section headers; every section counts
//   </textarea>
//
// The page has no deck title. A missing deck is a 404, which the client reports; a page without the deck field
// (a redesign) is null; a deck with no cards is an empty list.
export const DECK_FIELD =
    /<textarea\b[^>]*\bid="deck"[^>]*>([^<]*)<\/textarea>/;
// The finish marker is any short upper-case code in parentheses, so an unknown one stays out of the card's name;
// only FINISHES set the finish (ADR 0008).
const LINE =
    /^(\d+)x?\s+(.+?)(?:\s+<([^<>]+)>)?(?:\s+\[([^[\]]+)\])?(?:\s+\(([A-Z]{1,3})\))?$/;
const FINISHES: Record<string, Finish> = { F: 'foil', FE: 'etched' };
// Goldfish's own id in place of a treatment's name ("Splinter Twin <01a08234-…> [SPG] (F)"): dropped, so the row is
// the set's printing (ADR 0008).
const GOLDFISH_ID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// MTGGoldfish spells some sets by their MTGO code ("Caltrops [7E]"), which Scryfall doesn't take, so they'd be priced
// by name alone: each to Scryfall's code. From Scryfall's /sets (`mtgo_code` → `code`), leaving out the two whose MTGO
// code is another set's Scryfall code (EVG, MED); PLIST, The List, is Goldfish's own.
const SCRYFALL_SETS: Record<string, string> = {
    '7e': '7ed',
    ap: 'apc',
    dar: 'dom',
    ex: 'exo',
    in: 'inv',
    mi: 'mir',
    mm: 'mmq',
    ms2: 'mps',
    ms3: 'mp2',
    ms4: 'med',
    ne: 'nem',
    od: 'ody',
    pc1: 'hop',
    plist: 'plst',
    pr: 'pcy',
    ps: 'pls',
    st: 'sth',
    te: 'tmp',
    ud: 'uds',
    ul: 'ulg',
    uz: 'usg',
    vi: 'vis',
    wl: 'wth'
};
const scryfallSet = (set: string) => {
    const code = set.toLowerCase();
    return Object.hasOwn(SCRYFALL_SETS, code) ? SCRYFALL_SETS[code]! : code;
};

export function parseMtggoldfish(html: string): ParsedList | null {
    const field = html.match(DECK_FIELD);
    if (!field) return null;
    const cards = decodeEntities(field[1]!)
        .split(/\r?\n/)
        .map(goldfishRow)
        .filter((card) => card !== null);
    return { cards: mergeRows(cards) };
}

// One of the deck field's lines ("1 Lotus Bloom [PRM-PRE] (F)") as a row; null for a section header or a line
// without a quantity. Also reads the lines Crawlora's deck API rebuilds (parsers/crawlora-mtggoldfish.ts).
export function goldfishRow(text: string): ListCard | null {
    const line = text.trim().match(LINE);
    const quantity = Number(line?.[1]);
    if (!line || quantity < 1) return null;
    const set = line[4]?.trim();
    const promo = set?.match(/^PRM-([\w-]+)$/i)?.[1]?.toUpperCase();
    const treatment = line[3]?.trim();
    const variant =
        treatment && !GOLDFISH_ID.test(treatment) ? treatment : undefined;
    return {
        name: line[2]!.trim(),
        quantity,
        finish: FINISHES[line[5] ?? ''] ?? 'nonfoil',
        // a promo group isn't a set: the printing is looked for by the group and the <…> (list-prices.ts)
        ...(set && !promo && { set: scryfallSet(set) }),
        ...(promo && { promo }),
        ...((variant || promo) && { variant: variant ?? 'promo' })
    };
}
