import { normalize } from '@/shared/matching';

// Parses a pasted card list into unique cards with counts. Accepts plain names (one per line) as well as
// common decklist exports — MTGGoldfish / MTGO (.txt) and MTG Arena:
//
//   Deck                          ← section headers are skipped
//   4 Lightning Bolt              ← quantity ("4", "4x") becomes the count; 1 without one; repeats add up,
//                                   to MAX_COUNT at most
//   1 Sol Ring (C21) 263          ← Arena set code + collector number stripped
//   1 Fire // Ice (MH3) 290 *F*   ← foil marker stripped, split names kept
//   1 Sacred Foundry <retro> [RVR] (F)   ← MTGGoldfish's treatment, set and finish stripped
//   SB: 2 Pyroblast               ← MTGO sideboard prefix stripped
//
// Links (e.g. an MTGGoldfish deck URL) aren't cards — they're returned separately, for the UI to import
// (replaceLink) or leave out.

const SECTION_HEADER =
    /^(deck|main ?deck|sideboard|side ?board|commander|companion|maybeboard|considering|about|name\b.*)$/i;
const URL = /^https?:\/\/\S+$/i;

// More copies than anyone buys. Past it, a count reads as "1e+38" and the totals and the plan run off the page.
export const MAX_COUNT = 10_000;

export type CardEntry = { name: string; count: number };
export type ParsedList = { cards: CardEntry[]; links: string[] };

export function parseCardList(text: string): ParsedList {
    const cards = new Map<string, CardEntry>(); // normalized name → entry, in first-seen order
    const links: string[] = [];

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (
            !line ||
            line.startsWith('//') ||
            line.startsWith('#') ||
            SECTION_HEADER.test(line)
        )
            continue;
        if (URL.test(line)) {
            links.push(line);
            continue;
        }

        const rest = line.replace(/^SB:\s*/i, '');
        const quantity = rest.match(/^(\d+)\s*x?\s+/i);
        const name = rest
            .slice(quantity?.[0].length ?? 0)
            // left on, the name fits no card in the server's index and costs a Scryfall lookup
            .replace(/(\s+<[^<>]+>)?\s+\[[^[\]]+\](\s+\([A-Z]{1,3}\))?$/i, '')
            .replace(/\s+\*[A-Z]+\*$/i, '')
            .replace(/\s+\([A-Z0-9]{2,6}\)(\s+[\w★-]+)?$/i, '')
            .trim();
        // the server's matching key, so "Æther Vial" and "Aether Vial" are one card; a name with nothing
        // searchable ("???") is dropped, as the server would drop it
        const key = normalize(name);
        if (!key) continue;

        const count = Number(quantity?.[1] ?? 1) || 1;
        const seen = cards.get(key);
        if (seen) seen.count = Math.min(seen.count + count, MAX_COUNT);
        else cards.set(key, { name, count: Math.min(count, MAX_COUNT) });
    }

    return { cards: [...cards.values()], links };
}

// The reverse, for filling the textarea from imported files: "4 Lightning Bolt", one per line.
export const formatCardList = (cards: CardEntry[]) =>
    cards.map((c) => `${c.count} ${c.name}`).join('\n');

// The text with `link`'s line replaced by `cards`, one per line: an imported list fills in where its link was.
export function replaceLink(text: string, link: string, cards: CardEntry[]) {
    const formatted = formatCardList(cards);
    return text
        .split(/\r?\n/)
        .map((line) => (line.trim() === link ? formatted : line))
        .join('\n');
}
