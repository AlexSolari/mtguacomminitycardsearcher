import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import {
    NEAR_VIEWPORT_MARGIN,
    resetNearViewport,
    watchNearViewport
} from '@/lib/near-viewport';

// Stands in for the browser's IntersectionObserver; `fire` reports elements as near the viewport.
class FakeObserver {
    static instances: FakeObserver[] = [];
    observed = new Set<Element>();
    constructor(
        private callback: (entries: IntersectionObserverEntry[]) => void,
        public options: IntersectionObserverInit
    ) {
        FakeObserver.instances.push(this);
    }
    observe(el: Element) {
        this.observed.add(el);
    }
    unobserve(el: Element) {
        this.observed.delete(el);
    }
    disconnect() {
        this.observed.clear();
    }
    fire(el: Element, isIntersecting = true) {
        this.callback([
            { target: el, isIntersecting } as IntersectionObserverEntry
        ]);
    }
}

const el = () => ({}) as Element;
const original = globalThis.IntersectionObserver;
afterAll(() => {
    globalThis.IntersectionObserver = original;
    resetNearViewport();
});

// each test starts with the fake in place and no observer yet, whatever ran before it
beforeEach(() => {
    resetNearViewport();
    FakeObserver.instances = [];
    globalThis.IntersectionObserver =
        FakeObserver as unknown as typeof IntersectionObserver;
});

describe('watchNearViewport', () => {
    test('runs the callback at once without IntersectionObserver', () => {
        // @ts-expect-error simulating a browser that lacks it
        delete globalThis.IntersectionObserver;
        const onNear = mock();
        const stop = watchNearViewport(el(), onNear);
        expect(onNear).toHaveBeenCalledTimes(1);
        stop(); // a no-op, safe to call from an effect cleanup
    });

    test('calls back once the element nears the viewport, then stops watching it', () => {
        const a = el();
        const onNear = mock();
        watchNearViewport(a, onNear);
        const [observer] = FakeObserver.instances;
        expect(observer!.options.rootMargin).toBe(NEAR_VIEWPORT_MARGIN);
        expect(observer!.observed.has(a)).toBe(true);

        observer!.fire(a, false);
        expect(onNear).not.toHaveBeenCalled();

        observer!.fire(a);
        observer!.fire(a);
        expect(onNear).toHaveBeenCalledTimes(1);
        expect(observer!.observed.has(a)).toBe(false);
    });

    test('shares one observer between elements', () => {
        const a = el();
        const b = el();
        const onA = mock();
        const onB = mock();
        watchNearViewport(a, onA);
        watchNearViewport(b, onB);
        expect(FakeObserver.instances).toHaveLength(1);

        FakeObserver.instances[0]!.fire(b);
        expect(onB).toHaveBeenCalledTimes(1);
        expect(onA).not.toHaveBeenCalled();
    });

    test('the returned function stops watching', () => {
        const a = el();
        const onNear = mock();
        const stop = watchNearViewport(a, onNear);
        stop();
        const [observer] = FakeObserver.instances;
        expect(observer!.observed.has(a)).toBe(false);
        observer!.fire(a);
        expect(onNear).not.toHaveBeenCalled();
    });

    test('a reset forgets every watch and the observer', () => {
        const onNear = mock();
        watchNearViewport(el(), onNear);
        const [first] = FakeObserver.instances;
        resetNearViewport();
        expect(first!.observed.size).toBe(0);
        watchNearViewport(el(), mock());
        expect(FakeObserver.instances).toHaveLength(2);
        expect(onNear).not.toHaveBeenCalled();
    });
});
