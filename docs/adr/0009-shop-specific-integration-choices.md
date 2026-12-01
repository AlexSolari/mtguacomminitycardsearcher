# 0009. Shop-specific integration choices

Status: Accepted. Recorded 2026-12-01 from code comments; the decisions predate this record.

## Context

Each shop is read its own way: a JSON API where it has one, else its search page (AGENTS.md, [Architecture rules](../../AGENTS.md#architecture-rules) and [Traps](../../AGENTS.md#traps-each-of-these-has-bitten-before)). AGENTS.md already records the shared rules and the shops' main traps (batching, Magic Swamp's 100-name cap, CartOn's query scoring, Nerdik's full-name matching). This record keeps the per-shop choices it doesn't.

## Decisions

### Citadel

#### 1. Read the page's Server Components data, not its markup

Citadel is a Next.js app with no public JSON API. Its search page is rendered on the server, and the props it hydrates with arrive as React Server Components data in inline `self.__next_f.push(...)` scripts. The rendered tiles show only name, condition, language, stock and price; the data also has the set, finish, variant, Scryfall image and available quantity. So the parser joins and decodes those scripts and reads `items` from them. Where: `nextFlightData` and `parseCitadel` in `src/server/shops/citadel/citadel-parser.ts`.

#### 2. Fetch only the first page of a search

`/singles?q=` matches part of the name and a page holds 24 items, which covers every printing in stock of all but the basic lands. So one request per card, no paging. Where: `CitadelCardSearcher` in `src/server/shops/citadel/citadel-card-searcher.ts`.

### Magic Swamp

#### 3. Requests at least 220 ms apart

The API allows 300 requests a minute (`ratelimit-policy: 300;w=60`), shared by every user. `ShopClient`'s default 200 ms gap would be exactly 300, so 220 ms leaves room for requests that arrive bunched up. Where: the client in `MagicswampCardSearcher`'s constructor, `src/server/shops/magicswamp/magicswamp-card-searcher.ts`; a test checks the rate stays under 300 a minute.

#### 4. Conditions shown as the site's own badges

The API's conditions are mapped to the badges Magic Swamp's site shows for them, so ours match what the user finds on the listing, even where the mapping isn't the obvious one: `excellent` is NM, `good` and `light_played` are LP, `played` MP, `poor` DMG. Where: `CONDITIONS` in `src/server/shops/magicswamp/magicswamp-parser.ts`.

### Nerdik

#### 5. Batch requests ask for 60 results a name, with a nominal quantity

The batch search's `limit` is 60, the API's maximum per name; it covers every printing of all but the basic lands, which is accepted. Each name must carry a `quantity`; it doesn't change what's returned, so it's always 1. Where: `NerdikCardSearcher.send` in `src/server/shops/nerdik/nerdik-card-searcher.ts`.

### CartOn

#### 6. Card names go in GraphQL variables, never in the query text

Lookups are batched into one query as aliases: lookup `i` is `c{i}`, with its own variables (`s{i}` its search, `a{i}` a page's cursor, `e{i}` a printing's set). The query text holds only our own fixed fields, so a name a user typed can't break or change the query. Where: `cartonQuery` in `src/server/shops/carton/carton-card-searcher.ts`.

## Consequences

- Citadel's parser depends on Next.js's RSC encoding, which can change with a framework upgrade even if the site looks the same; `warnIfEmpty` is how that shows up. A search with more than 24 printings in stock (a basic land) shows only the first page.
- Lowering Magic Swamp's interval below 200 ms would exceed its limit for every user at once.
- If Magic Swamp changes its badges, `CONDITIONS` should follow the site, not the API's names.
- Nerdik may cut off a basic land's printings at 60. If the API raises its maximum, raise `limit`.
- Any new CartOn lookup must add its values as variables in `cartonQuery`, and its fields to `complexity()`.
