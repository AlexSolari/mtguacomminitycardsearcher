import type { MouseEvent } from 'react';

// Fired on our own pushState, which (unlike going back or forward) raises no popstate
const NAVIGATED = 'navigated';

type Click = Pick<
    MouseEvent,
    | 'button'
    | 'metaKey'
    | 'ctrlKey'
    | 'shiftKey'
    | 'altKey'
    | 'defaultPrevented'
>;

// A click the browser would follow in this tab: the main button and no modifier (those open a new tab or window,
// which should still get the whole page).
export const isPlainClick = (e: Click) =>
    !e.defaultPrevented &&
    e.button === 0 &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.shiftKey &&
    !e.altKey;

// Shows another of our pages without loading the document again: frontend.tsx picks the page from the path.
export function navigate(href: string) {
    history.pushState(null, '', href);
    scrollTo(0, 0);
    dispatchEvent(new Event(NAVIGATED));
}

// onClick for a link to another of our pages, so a plain click doesn't reload the document.
export function followInApp(e: MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(e)) return;
    e.preventDefault();
    navigate(e.currentTarget.getAttribute('href')!);
}

// Calls `listener` whenever the address changes: our navigate(), or the browser's back and forward.
export function onNavigate(listener: () => void) {
    addEventListener('popstate', listener);
    addEventListener(NAVIGATED, listener);
    return () => {
        removeEventListener('popstate', listener);
        removeEventListener(NAVIGATED, listener);
    };
}

// The query `search` with `key` set to `value`, or without it when `value` is null: '' or '?…'.
export function withParam(search: string, key: string, value: string | null) {
    const params = new URLSearchParams(search);
    if (value === null) params.delete(key);
    else params.set(key, value);
    const query = params.toString();
    return query ? `?${query}` : '';
}
