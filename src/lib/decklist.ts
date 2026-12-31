import { normalize } from '@/shared/matching';

// Parses a pasted card list into unique cards with counts. Accepts plain names (one per line) as well as
// common decklist exports — MTGGoldfish / MTGO (.txt) and MTG Arena:
//
//   Deck                          ← section headers are skipped: "SIDEBOARD:" and "Sideboard (15)" too
//   Creatures (24)                ← so is a card type, when a colon or a tally shows it's a header
//   4 Lightning Bolt              ← quantity ("4", "4x") becomes the count; 1 without one; repeats add up,
//                                   to MAX_COUNT at most
//   Lightning Bolt x4             ← the count may come last
//   1 Sol Ring (C21) 263          ← Arena set code + collector number stripped
//   1 Fire // Ice (MH3) 290 *F*   ← foil marker stripped, split names kept
//   1 Sacred Foundry <retro> [RVR] (F)   ← MTGGoldfish's treatment, set and finish stripped
//   SB: 2 Pyroblast               ← MTGO sideboard prefix stripped
//
// Links (e.g. an MTGGoldfish deck URL) aren't cards — they're returned separately, for the UI to import
// (replaceLink) or leave out.

const SECTION_HEADER =
    /^(((deck|main ?(deck|board)|side ?board|commander|companion|maybeboard|considering|about)(\s*(:|\(\d+\)\s*:?))?)|name\b.*)$/i;
// "Creatures (24)", "Instants and Sorceries:". The colon or the tally is required: "Lands" and "Spells" alone are cards.
const TYPE =
    '(creature|land|instant|sorcery|sorcerie|artifact|enchantment|planeswalker|battle|spell|token|other)s?';
const TYPE_HEADER = new RegExp(
    `^((basic|other|non-?creature|non-?land) )?${TYPE}((, | ?[&/] ?| and )${TYPE})*\\s*(:|\\(\\d+\\)\\s*:?)$`,
    'i'
);
// "4", "4x", "x4", with a Latin x or the Cyrillic х that a Ukrainian keyboard types.
const LEADING_COUNT = /^[xх]?(\d+)\s*[xх]?\s+/i;
const TRAILING_COUNT = /\s+[xх](\d+)$/i;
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
            SECTION_HEADER.test(line) ||
            TYPE_HEADER.test(line)
        )
            continue;
        if (URL.test(line)) {
            links.push(line);
            continue;
        }

        const rest = line.replace(/^SB:\s*/i, '');
        const leading = rest.match(LEADING_COUNT);
        let quantity = leading?.[1];
        const withoutCount = (text: string) =>
            text.replace(TRAILING_COUNT, (match, n: string) => {
                if (quantity !== undefined) return match;
                quantity = n;
                return '';
            });
        // the count goes first, or "(M10) x4" would lose it as a collector number; and again, for "x4 (M10)"
        const name = withoutCount(
            withoutCount(rest.slice(leading?.[0].length ?? 0))
                // left on, the name fits no card in the server's index and costs a Scryfall lookup
                .replace(
                    /(\s+<[^<>]+>)?\s+\[[^[\]]+\](\s+\([A-Z]{1,3}\))?$/i,
                    ''
                )
                .replace(/\s+\*[A-Z]+\*$/i, '')
                .replace(/\s+\([A-Z0-9]{2,6}\)(\s+[\w★-]+)?$/i, '')
        ).trim();
        // the server's matching key, so "Æther Vial" and "Aether Vial" are one card; a name with nothing
        // searchable ("???") is dropped, as the server would drop it
        const key = normalize(name);
        if (!key) continue;

        const count = Number(quantity ?? 1) || 1;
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
