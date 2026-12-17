import { decodeEntities } from '@/server/shops/parse-helpers';
import { mergeRows, type ParsedList } from '@/server/lists/list-card';
import { goldfishRow } from '@/server/lists/parsers/mtggoldfish';

// An MTGGoldfish deck from Crawlora's hosted API (api.crawlora.net/api/v1/mtggoldfish/deck?id=<deck>), which reads
// the deck page MTGGoldfish keeps behind a Cloudflare challenge (ADR 0019). One entry per row of a section:
//
//   { "code": 200, "msg": "OK", "data": { "id": "6906342", "cards": [
//       { "quantity": 1, "section": "main",
//         "card": { "card_id": "Lotus Bloom [PRM-PRE] (F)", "name": "Lotus Bloom", "set_code": "PRM-PRE" } },
//       { "quantity": 2, "section": "sideboard", "card": { "card_id": "…", "name": "Boseiju, Who Endures",
//         "set_code": "NEO" } } ] } }
//
// `card_id` is MTGGoldfish's own name for the printing, as its proxy printer lists it ("Name <treatment> [SET] (F)"),
// so each row is read as that line, by the proxy printer's parser; a `card_id` that isn't one (it doesn't start with
// the card's name) gives way to `name [set_code]`, without the treatment or finish. Every section counts.
// An answer without a card list (an error's envelope, a redesign) is null; a deck with no cards is an empty list.
type Entry = {
    quantity?: unknown;
    card?: { card_id?: unknown; name?: unknown; set_code?: unknown };
};

export function parseCrawloraMtggoldfish(body: string): ParsedList | null {
    let answer: { data?: { cards?: unknown } };
    try {
        answer = JSON.parse(body);
    } catch {
        return null;
    }
    const entries = answer?.data?.cards;
    if (!Array.isArray(entries)) return null;
    const cards = (entries as Entry[])
        .map((entry) => {
            const quantity = entry?.quantity;
            const line = printing(entry?.card);
            return Number.isInteger(quantity) && line
                ? goldfishRow(`${quantity} ${line}`)
                : null;
        })
        .filter((card) => card !== null);
    return { cards: mergeRows(cards) };
}

const text = (value: unknown) =>
    typeof value === 'string' ? decodeEntities(value).trim() : '';

function printing(card: Entry['card']): string | null {
    const name = text(card?.name);
    const id = text(card?.card_id);
    if (id && (!name || id.toLowerCase().startsWith(name.toLowerCase())))
        return id;
    if (!name) return null;
    const set = text(card?.set_code);
    return set ? `${name} [${set}]` : name;
}
