import { MAX_WATCH_PRICE } from '@/shared/watches';

// A watch's price limit as typed: whole hryvnias, '' for any price; undefined when it isn't one.
export function typedPrice(text: string): number | null | undefined {
    const trimmed = text.trim();
    if (trimmed === '') return null;
    if (!/^\d+$/.test(trimmed)) return undefined;
    const price = Number(trimmed);
    return price >= 1 && price <= MAX_WATCH_PRICE ? price : undefined;
}
