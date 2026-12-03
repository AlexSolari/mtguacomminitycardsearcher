import { useEffect, useState } from 'react';
import type { MyWatches, Watch, WatchError } from '@/shared/watches';
import { SERVER_ERROR } from '@/components/layout/page-layout';
import {
    ApiError,
    deleteWatch,
    fetchMyWatches,
    saveWatch
} from '@/lib/account-api';

const WATCH_ERRORS: Record<WatchError, string> = {
    'invalid-card': 'Це не схоже на назву карти.',
    'unknown-card':
        'Не знаємо такої карти. Перевірте назву: її можна шукати й українською чи іншою мовою, як у пошуку.',
    'lookup-unavailable':
        'Не вдалося перевірити назву карти. Спробуйте ще раз за хвилину.',
    'invalid-price': 'Ціна має бути цілим числом гривень, більшим за нуль.',
    'too-many':
        'Ви вже стежите за максимальною кількістю карт. Видаліть одну, щоб додати іншу.'
};

// A user's card watches (/watches), loaded once, and the changes they can make. Like useMyLists: each change applies
// to the latest state, only a 401 reloads the page, and any other failure shows as `error` until the next change.
export function useMyWatches() {
    // undefined while loading, null if loading failed
    const [data, setData] = useState<MyWatches | null>();
    const [error, setError] = useState<string | null>(null);

    const fail = (err: unknown) => {
        if (err instanceof ApiError && err.status === 401) location.reload();
        else if (
            err instanceof ApiError &&
            err.code !== null &&
            Object.hasOwn(WATCH_ERRORS, err.code)
        )
            setError(WATCH_ERRORS[err.code as WatchError]);
        else setError(SERVER_ERROR);
    };

    useEffect(() => {
        fetchMyWatches()
            .then(setData)
            .catch((err) => {
                setData(null);
                fail(err);
            });
    }, []);

    return {
        data,
        error,

        // Watches the card, or updates and renews the watch on it. The saved watch, or null when it failed.
        async save(
            card: string,
            maxPrice: number | null
        ): Promise<Watch | null> {
            setError(null);
            try {
                const watch = await saveWatch({ card, maxPrice });
                // a renewed watch keeps its place: the list is by when each was first added
                setData(
                    (d) =>
                        d && {
                            ...d,
                            watches: d.watches.some((w) => w.id === watch.id)
                                ? d.watches.map((w) =>
                                      w.id === watch.id ? watch : w
                                  )
                                : [watch, ...d.watches]
                        }
                );
                return watch;
            } catch (err) {
                fail(err);
                return null;
            }
        },

        // Watches each card in turn, at any price, as a search's "Стежити за всіма" asks. Unlike save, a card's
        // failure doesn't set `error`: it's in the answer, with why, and the rest go on.
        async saveMany(cards: string[]): Promise<{
            added: Watch[];
            failed: { card: string; reason: string }[];
        }> {
            setError(null);
            const added: Watch[] = [];
            const failed: { card: string; reason: string }[] = [];
            for (const card of cards) {
                try {
                    added.push(await saveWatch({ card, maxPrice: null }));
                } catch (err) {
                    if (err instanceof ApiError && err.status === 401) {
                        location.reload();
                        break;
                    }
                    failed.push({
                        card,
                        reason:
                            err instanceof ApiError &&
                            err.code !== null &&
                            Object.hasOwn(WATCH_ERRORS, err.code)
                                ? WATCH_ERRORS[err.code as WatchError]
                                : SERVER_ERROR
                    });
                }
            }
            const ids = new Set(added.map((w) => w.id));
            setData(
                (d) =>
                    d && {
                        ...d,
                        watches: [
                            ...added.toReversed(),
                            ...d.watches.filter((w) => !ids.has(w.id))
                        ]
                    }
            );
            return { added, failed };
        },

        async remove(id: number) {
            setError(null);
            try {
                await deleteWatch(id);
                setData(
                    (d) =>
                        d && {
                            ...d,
                            watches: d.watches.filter((w) => w.id !== id)
                        }
                );
            } catch (err) {
                fail(err);
            }
        }
    };
}
