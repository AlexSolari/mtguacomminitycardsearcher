import type { SubmittedLists } from '@/shared/account';
import { useAccountData } from '@/hooks/use-account-data';
import {
    deleteList,
    fetchMyLists,
    setDefaultRate,
    setListRate,
    submitLists
} from '@/lib/account-api';

export const NO_LINKS =
    'Тут немає посилань на списки MTGGoldfish, ManaBox або Moxfield. Скопіюйте адресу сторінки зі списком або все повідомлення з посиланнями.';

// A trader's own lists (/lists), loaded once, and the changes they can make to them (see useAccountData).
export function useMyLists() {
    const { data, setData, error, change } = useAccountData(fetchMyLists, {
        'no-links': NO_LINKS
    });

    return {
        data,
        error,

        // Adds every list linked in `text`: one link, or a whole post with several (the way traders share their
        // lists in Telegram groups). What it did, or null when it failed.
        async add(text: string): Promise<SubmittedLists | null> {
            let result: SubmittedLists | null = null;
            await change(async () => {
                const submitted = await submitLists(text);
                result = submitted;
                setData(
                    (d) =>
                        d && { ...d, lists: [...submitted.added, ...d.lists] }
                );
            });
            return result;
        },

        remove: (id: number) =>
            change(async () => {
                await deleteList(id);
                setData(
                    (d) =>
                        d && { ...d, lists: d.lists.filter((l) => l.id !== id) }
                );
            }),

        saveDefaultRate: (usdRate: number | null) =>
            change(async () => {
                await setDefaultRate(usdRate);
                setData((d) => d && { ...d, usdRate });
            }),

        saveListRate: (id: number, usdRate: number | null) =>
            change(async () => {
                const list = await setListRate(id, usdRate);
                setData(
                    (d) =>
                        d && {
                            ...d,
                            lists: d.lists.map((l) => (l.id === id ? list : l))
                        }
                );
            })
    };
}
