// Rebuilds src/server/scryfall/card-names.json, the card names the name resolver looks typed names up in before asking
// Scryfall (src/server/scryfall/card-index.ts), from Scryfall's oracle-cards bulk file (one entry per card).
//   bun scripts/update-card-names.ts                  downloads the latest (one API request, then a ~25 MB gzipped
//                                                     file from data.scryfall.io, which isn't rate-limited)
//   bun scripts/update-card-names.ts <file.json[l]>   reads a downloaded copy (JSON array or one card per line,
//                                                     gzipped or not)
// Run it after each set release: until then, the new set's names fall back to Scryfall's API.
import type { CardNameEntry } from '@/server/scryfall/card-index';
import { SCRYFALL_HEADERS as HEADERS } from '@/server/scryfall/scryfall-client';

type BulkCard = {
    name: string;
    layout: string;
    set_type: string;
    card_faces?: { name: string }[];
};

// Art cards, tokens and emblems: nobody buys singles by these names, and they'd shadow real cards' (ADR 0001).
const SKIP_LAYOUTS = new Set([
    'art_series',
    'token',
    'double_faced_token',
    'emblem'
]);

// Arena-only cards, by set type rather than by digital printing: Tundra's listed printing is an MTGO one (ADR 0001).
const SKIP_SET_TYPES = new Set(['alchemy']);

async function download(): Promise<{ text: string; source: string }> {
    const res = await fetch('https://api.scryfall.com/bulk-data/oracle-cards', {
        headers: HEADERS
    });
    if (!res.ok) throw new Error(`Scryfall bulk-data: HTTP ${res.status}`);
    // Scryfall once gave a JSON array (`download_uri`); now it gives gzipped JSONL (`jsonl_download_uri`) only.
    const { download_uri, jsonl_download_uri, updated_at } =
        (await res.json()) as {
            download_uri?: string;
            jsonl_download_uri?: string;
            updated_at: string;
        };
    const uri = download_uri ?? jsonl_download_uri;
    if (!uri) throw new Error('Scryfall bulk-data: no download link');
    console.log(`downloading ${uri}`);
    const file = await fetch(uri, { headers: HEADERS });
    if (!file.ok) throw new Error(`Scryfall bulk file: HTTP ${file.status}`);
    return {
        text: textOf(new Uint8Array(await file.arrayBuffer())),
        source: `oracle-cards ${updated_at}`
    };
}

async function read(path: string): Promise<{ text: string; source: string }> {
    const name = path.split(/[\\/]/).pop()!;
    return { text: textOf(await Bun.file(path).bytes()), source: name };
}

// A gzipped file (it starts with gzip's magic bytes, 1f 8b) is unpacked; any other is read as UTF-8.
function textOf(bytes: Uint8Array<ArrayBuffer>) {
    const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
    return new TextDecoder().decode(gzipped ? Bun.gunzipSync(bytes) : bytes);
}

const arg = process.argv[2];
const { text, source } = arg ? await read(arg) : await download();
const all: BulkCard[] = text.trimStart().startsWith('[')
    ? JSON.parse(text)
    : text
          .split('\n')
          .filter((l) => l.trim())
          .map((l) => JSON.parse(l));

const cards: CardNameEntry[] = all
    .filter(
        (c) => !SKIP_LAYOUTS.has(c.layout) && !SKIP_SET_TYPES.has(c.set_type)
    )
    .map((c) =>
        c.card_faces?.length
            ? [c.name, ...c.card_faces.map((f) => f.name)]
            : c.name
    )
    .sort((a, b) => {
        const [x, y] = [a, b].map((e) => (typeof e === 'string' ? e : e[0]!));
        return x! < y! ? -1 : x! > y! ? 1 : 0;
    });

// A card per line, sorted, so a refresh's diff shows the cards it added
const body = `{\n"source": ${JSON.stringify(source)},\n"cards": [\n${cards
    .map((c) => JSON.stringify(c))
    .join(',\n')}\n]\n}\n`;
const out = new URL('../src/server/scryfall/card-names.json', import.meta.url);
await Bun.write(out, body);
console.log(
    `card-names.json  ${cards.length} cards (of ${all.length})  ${(body.length / 1024).toFixed(0)} KB`
);
