import { HttpError } from '@/server/outbound/shop-client';

// 400, 413, 422. Not 401/403: a bad key or a block fails every request, so splitting would only spend the budget
// (ADR 0002).
export function rejectsInput(err: unknown) {
    return err instanceof HttpError && [400, 413, 422].includes(err.status);
}

// Sends `items` in one request. When the API rejects it for its input (see rejectsInput), it's split in half and each
// half sent the same way, so one bad item costs about 2·log₂(n) extra requests and only its own request fails. Any
// other error, or a rejection once the items can't be split, goes to `fail` with the items it covers.
// `splits.left` caps the extra requests (two per split), in case every item is rejected; a caller that gives up
// (`signal`) splits no further (ADR 0002).
export async function sendSplittingOnRejection<T>(
    items: T[],
    send: (items: T[]) => Promise<void>,
    fail: (items: T[], err: unknown) => void,
    {
        signal,
        splits = { left: Infinity }
    }: { signal?: AbortSignal; splits?: { left: number } } = {}
): Promise<void> {
    try {
        await send(items);
    } catch (err) {
        if (
            items.length > 1 &&
            rejectsInput(err) &&
            !signal?.aborted &&
            splits.left >= 2
        ) {
            splits.left -= 2;
            const half = Math.ceil(items.length / 2);
            const options = { signal, splits };
            await sendSplittingOnRejection(
                items.slice(0, half),
                send,
                fail,
                options
            );
            await sendSplittingOnRejection(
                items.slice(half),
                send,
                fail,
                options
            );
        } else fail(items, err);
    }
}
