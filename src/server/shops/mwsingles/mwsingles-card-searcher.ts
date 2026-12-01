import type { CardResult } from '@/shared/search-result';
import type { CardSearcher } from '@/server/search/card-searcher';
import {
    MWSINGLES_BASE,
    type MwsinglesInventory
} from '@/server/shops/mwsingles/mwsingles-inventory';
import { parseMwsingles } from '@/server/shops/mwsingles/mwsingles-parser';

// Magic World (mwsingles.com) through its partner API: its whole stock is synced hourly (MwsinglesInventory), and
// searches read that copy, so they send the shop nothing and aren't cached (CachedCardSearcher). The API's list
// review isn't used: 10 requests a minute, one at a time, and only a preview of each card's offers (ADR 0013).
// Names match exactly, either face of a double-faced card included, so the shop gives no fuzzy "other matches".
export class MwsinglesCardSearcher implements CardSearcher {
    readonly shop = 'mwsingles';

    constructor(
        private readonly inventory: Pick<MwsinglesInventory, 'find'>,
        private readonly base = MWSINGLES_BASE
    ) {}

    async search(
        card: string,
        _signal?: AbortSignal,
        fullName = card
    ): Promise<CardResult[]> {
        return parseMwsingles(this.inventory.find(card, fullName), this.base);
    }
}
