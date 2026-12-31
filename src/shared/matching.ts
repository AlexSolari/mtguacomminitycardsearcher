// Card name matching. Shared between server and frontend — keep free of server-only imports.
import type { CardResult } from '@/shared/search-result';

// "Jace, the Mind-Sculptor" → "jace the mind sculptor"; "Æther Vial" / "Lim-Dûl's Vault" → "aether vial" / "lim dul s vault"
export const normalize = (s: string) =>
    s
        .toLowerCase()
        .replace(/æ/g, 'ae') // a ligature, not a letter with an accent, so NFKD leaves it alone
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

// Is `listing` exactly the searched card, ignoring shop decorations? Handles:
//   "Daze (PLST-DD2-23)"                         (CartOn set suffix)
//   "Daze — Nemesis #29, Foil, English"          (Nerdik edition suffix)
//   "Fire // Ice"                                (either face of a split / MDFC card, or the full name)
// `fullName` is the searched card's whole name, when it's known (SearchResult.fullName). A face can have another card's
// name, so then every face listed must be the card's own: "Emeritus of Woe // Demonic Tutor" isn't Demonic Tutor
// (ADR 0010).
export function isExactMatch(
    listing: string,
    query: string,
    fullName?: string
) {
    const q = normalize(query);
    const name = listing
        .split(' — ')[0]!
        .replace(/\s+\([A-Z0-9]+-[^)]*\)$/i, '');
    if (normalize(name) === q) return true;
    const faces = facesOf(name);
    if (!faces.includes(q)) return false;
    if (fullName === undefined) return true;
    // not a comparison of whole names: shops repeat faces ("Swamp // Swamp")
    const own = facesOf(fullName);
    return faces.every((f) => own.includes(f));
}

// A card's name as Scryfall writes it: "!!!sol ring???" → "Sol Ring". The name resolver keeps the typed spelling when
// it's the card's already (ADR 0001); this is for asking shops and for storing a name. `fullName` is the whole card's
// name ("Fire // Ice"), and the answer is it or the face `name` is of. A name that's neither comes back as it is.
export function properName(name: string, fullName: string): string {
    const q = normalize(name);
    return (
        [fullName, ...fullName.split(' // ')].find((n) => normalize(n) === q) ??
        name
    );
}

const facesOf = (name: string) => name.split(' // ').map(normalize);

// Art Series cards are art cards, not playable copies (ADR 0010).
// Their set is "<Set> Art Series" ("Modern Horizons 3 Art Series"), and the name a shop lists carries it.
export const ART_SERIES = /\bart series\b/i;
export const isArtSeries = (l: CardResult) =>
    l.artSeries === true || ART_SERIES.test(l.name);

// Scryfall's search for the card with exactly this name. A name's own quotes (Henzie "Toolbox" Torre) are left out:
// they'd end the query's, escaped or not, and Scryfall finds the card without them.
export const exactNameQuery = (name: string) =>
    `!"${name.replaceAll('"', '')}"`;
