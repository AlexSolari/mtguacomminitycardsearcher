import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { MouseEvent } from 'react';
import {
    followInApp,
    isPlainClick,
    navigate,
    onNavigate,
    withParam
} from '@/lib/navigation';

const CLICK = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false
};

describe('isPlainClick', () => {
    test('a main-button click without modifiers is followed in the app', () => {
        expect(isPlainClick(CLICK)).toBe(true);
    });

    test('a modifier, another button or a handled click is left to the browser', () => {
        expect(isPlainClick({ ...CLICK, ctrlKey: true })).toBe(false);
        expect(isPlainClick({ ...CLICK, metaKey: true })).toBe(false);
        expect(isPlainClick({ ...CLICK, shiftKey: true })).toBe(false);
        expect(isPlainClick({ ...CLICK, altKey: true })).toBe(false);
        expect(isPlainClick({ ...CLICK, button: 1 })).toBe(false);
        expect(isPlainClick({ ...CLICK, defaultPrevented: true })).toBe(false);
    });
});

describe('withParam', () => {
    test('sets a parameter, keeping the others', () => {
        expect(withParam('', 'tab', 'watches')).toBe('?tab=watches');
        expect(withParam('?a=1&tab=sellers', 'tab', 'watches')).toBe(
            '?a=1&tab=watches'
        );
    });

    test('removes it for null, leaving no bare "?"', () => {
        expect(withParam('?tab=watches', 'tab', null)).toBe('');
        expect(withParam('?a=1&tab=watches', 'tab', null)).toBe('?a=1');
    });
});

describe('navigate', () => {
    const realHistory = globalThis.history;
    const realScrollTo = globalThis.scrollTo;
    let pushed: string[] = [];
    let scrolls = 0;
    // tests run outside a browser: stand-ins record the pushes and scrolls
    beforeEach(() => {
        pushed = [];
        scrolls = 0;
        globalThis.history = {
            pushState: (_: unknown, __: string, url: string) => pushed.push(url)
        } as unknown as History;
        globalThis.scrollTo = (() => scrolls++) as typeof scrollTo;
    });
    afterEach(() => {
        globalThis.history = realHistory;
        globalThis.scrollTo = realScrollTo;
    });

    test('pushes the address, scrolls to the top and tells the listeners', () => {
        let heard = 0;
        const stop = onNavigate(() => heard++);
        navigate('/admin');
        expect(pushed).toEqual(['/admin']);
        expect(scrolls).toBe(1);
        expect(heard).toBe(1);
        stop();
        navigate('/lists');
        expect(heard).toBe(1);
    });

    test('listeners hear the browser going back or forward', () => {
        let heard = 0;
        const stop = onNavigate(() => heard++);
        dispatchEvent(new Event('popstate'));
        stop();
        dispatchEvent(new Event('popstate'));
        expect(heard).toBe(1);
    });

    const click = (overrides: Partial<typeof CLICK> = {}) => {
        let prevented = false;
        const event = {
            ...CLICK,
            ...overrides,
            preventDefault: () => (prevented = true),
            currentTarget: { getAttribute: () => '/watches' }
        } as unknown as MouseEvent<HTMLAnchorElement>;
        followInApp(event);
        return prevented;
    };

    test('followInApp takes a plain click in place', () => {
        expect(click()).toBe(true);
        expect(pushed).toEqual(['/watches']);
    });

    test('followInApp leaves a ctrl-click to the browser', () => {
        expect(click({ ctrlKey: true })).toBe(false);
        expect(pushed).toEqual([]);
    });
});
