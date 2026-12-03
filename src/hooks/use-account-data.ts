import { useEffect, useState } from 'react';
import { errorText, reloadIfSignedOut } from '@/lib/api-error';

// Data of the signed-in user's that a page loads once and then changes (their lists, their watches). `data` is
// undefined while loading and null if loading failed. Changes apply to the latest state (`setData` with a function),
// and only a 401 reloads the page (ADR 0012); any other failure shows as `error`, in `messages`' words for the
// server's error codes, until the next change.
export function useAccountData<T>(
    load: () => Promise<T>,
    messages: Partial<Record<string, string>> = {}
) {
    const [data, setData] = useState<T | null>();
    const [error, setError] = useState<string | null>(null);

    const fail = (err: unknown) => {
        if (!reloadIfSignedOut(err)) setError(errorText(err, messages));
    };

    useEffect(() => {
        load()
            .then(setData)
            .catch((err) => {
                setData(null);
                fail(err);
            });
    }, []);

    // Runs a change, clearing the last error first; false when it failed.
    const change = async (run: () => Promise<void>) => {
        setError(null);
        try {
            await run();
            return true;
        } catch (err) {
            fail(err);
            return false;
        }
    };

    return { data, setData, error, setError, change };
}
