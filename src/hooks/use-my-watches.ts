import type { Watch, WatchError } from '@/shared/watches';
import { useAccountData } from '@/hooks/use-account-data';
import { deleteWatch, fetchMyWatches, saveWatch } from '@/lib/account-api';
import { errorText, reloadIfSignedOut } from '@/lib/api-error';

const WATCH_ERRORS: Record<WatchError, string> = {
    'invalid-card': 'Це не схоже на назву карти.',
    'unknown-card':
        'Не знаємо такої карти. Перевірте назву: її можна шукати й українською чи іншою мовою, як у пошуку.',
    'lookup-unavailable':
        'Не вдалося перевірити назву карти. Спробуйте ще раз за хвилину.',
    'invalid-price': 'Ціна має бути цілим числом гривень, більшим за нуль.',
    'too-many':
        'Ви вже стежите за максимальною кількістю карт. Видаліть одну, щоб додати іншу.',
    'too-soon': 'Забагато нових карт поспіль. Спробуйте ще раз за хвилину.'
};

// What saveMany did: the watches added, and each card that failed with why.
export type SavedMany = {
    added: Watch[];
    failed: { card: string; reason: string }[];
};

// A user's card watches (/watches), loaded once, and the changes they can make (see useAccountData).
export function useMyWatches() {
    const { data, setData, error, setError, change } = useAccountData(
        fetchMyWatches,
        WATCH_ERRORS
    );

    return {
        data,
        error,

        // Watches the card, or updates and renews the watch on it. The saved watch, or null when it failed.
        async save(
            card: string,
            maxPrice: number | null
        ): Promise<Watch | null> {
            let saved: Watch | null = null;
            await change(async () => {
                const watch = await saveWatch({ card, maxPrice });
                saved = watch;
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
            });
            return saved;
        },

        // Watches each card in turn, at any price, as a search's "Стежити за всіма" asks. Unlike save, a card's
        // failure doesn't set `error`: it's in the answer, with why, and the rest go on.
        async saveMany(cards: string[]): Promise<SavedMany> {
            setError(null);
            const added: Watch[] = [];
            const failed: SavedMany['failed'] = [];
            for (const card of cards) {
                try {
                    added.push(await saveWatch({ card, maxPrice: null }));
                } catch (err) {
                    if (reloadIfSignedOut(err)) break;
                    failed.push({ card, reason: errorText(err, WATCH_ERRORS) });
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

        remove: (id: number) =>
            change(async () => {
                await deleteWatch(id);
                setData(
                    (d) =>
                        d && {
                            ...d,
                            watches: d.watches.filter((w) => w.id !== id)
                        }
                );
            })
    };
}
