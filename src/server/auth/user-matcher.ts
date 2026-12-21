const lower = (text: string) => text.toLocaleLowerCase('uk');

// A moderator's search for a user (a seller, a card watcher): "@name" is the start of their username (what
// "Показати списки" sends); anything else, a piece of their username or Telegram name. Ignoring case, Cyrillic too,
// which SQLite's LIKE wouldn't.
export function userMatcher(query: string) {
    if (query.startsWith('@')) {
        const start = lower(query.slice(1));
        return (u: { username: string | null }) =>
            u.username !== null && lower(u.username).startsWith(start);
    }
    const needle = lower(query);
    return (u: { username: string | null; displayName: string }) =>
        [u.username, u.displayName].some(
            (f) => f !== null && lower(f).includes(needle)
        );
}
