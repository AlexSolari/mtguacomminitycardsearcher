import { useEffect, useRef, useState, type DependencyList } from 'react';

// What `load` gives, loaded again whenever `deps` change: undefined while loading (or while `load` is null, with
// nothing to load), null if it failed, which `onError` hears about. The answer to a load that a newer one replaced
// is dropped, so a slow answer for an old tab or search can't show over the current one.
// `reloads` going up loads the same thing again, and what's shown stays until the new answer: a page that went back to
// "loading" would close whatever its user had open.
export function useLoader<T>(
    load: (() => Promise<T>) | null,
    deps: DependencyList,
    onError?: (err: unknown) => void,
    reloads = 0
): T | null | undefined {
    const [value, setValue] = useState<T | null>();
    const loaded = useRef<DependencyList | null>(null);
    useEffect(() => {
        const same = loaded.current?.every((d, i) => Object.is(d, deps[i]));
        loaded.current = deps;
        setValue((shown) => (same && load ? (shown ?? undefined) : undefined));
        if (!load) return;
        let live = true;
        load()
            .then((v) => live && setValue(v))
            .catch((err) => {
                if (!live) return;
                setValue(null);
                onError?.(err);
            });
        return () => {
            live = false;
        };
    }, [...deps, reloads]);
    return value;
}
