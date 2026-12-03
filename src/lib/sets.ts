// A copy of `set` with `item` taken out if it was in, put in if it wasn't: for selections kept in React state, which
// must be replaced rather than changed.
export function toggled<T>(set: ReadonlySet<T>, item: T): Set<T> {
    const next = new Set(set);
    if (!next.delete(item)) next.add(item);
    return next;
}
