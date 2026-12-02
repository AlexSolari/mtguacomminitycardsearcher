// Calls `onNear` once, when `el` comes within NEAR_VIEWPORT_MARGIN of the viewport.
// Used instead of native `loading='lazy'`, which starts too early; one observer serves every element (ADR 0012).
export const NEAR_VIEWPORT_MARGIN = '500px 0px';

type Callback = () => void;

let observer: IntersectionObserver | null = null;
const callbacks = new Map<Element, Callback>();

function sharedObserver() {
    observer ??= new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const onNear = callbacks.get(entry.target);
                unwatch(entry.target);
                onNear?.();
            }
        },
        { rootMargin: NEAR_VIEWPORT_MARGIN }
    );
    return observer;
}

function unwatch(el: Element) {
    if (!callbacks.delete(el)) return;
    observer?.unobserve(el);
}

// Stops every watch and drops the shared observer; the next watch creates one again. For tests, so each starts
// with none whatever ran before it.
export function resetNearViewport() {
    observer?.disconnect();
    observer = null;
    callbacks.clear();
}

// Returns a function that stops watching. Without IntersectionObserver, `onNear` runs at once.
export function watchNearViewport(el: Element, onNear: Callback) {
    if (typeof IntersectionObserver === 'undefined') {
        onNear();
        return () => {};
    }
    callbacks.set(el, onNear);
    sharedObserver().observe(el);
    return () => unwatch(el);
}
