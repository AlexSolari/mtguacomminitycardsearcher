import { afterAll, afterEach, beforeAll } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// A browser for component tests (happy-dom), only in the files that ask for one: the server's tests run in the same
// process and must keep Bun's globals. A component test file calls useDom() at its top.
//
// Bun's own fetch, streams, timers and the like stay: tests fake fetch with Bun's Response (tests/fake-fetch.ts),
// and happy-dom's would replace them with its own.
const KEEP = [
    'fetch',
    'Request',
    'Response',
    'Headers',
    'FormData',
    'Blob',
    'File',
    'ReadableStream',
    'WritableStream',
    'TransformStream',
    'TextDecoderStream',
    'TextEncoderStream',
    'TextEncoder',
    'TextDecoder',
    'AbortController',
    'AbortSignal',
    'URL',
    'URLSearchParams',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'queueMicrotask',
    'structuredClone',
    'console'
];

function register() {
    const kept = KEEP.map(
        (key) =>
            [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
    );
    GlobalRegistrator.register({ url: 'http://localhost/' });
    for (const [key, descriptor] of kept)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
}

export function useDom() {
    beforeAll(register);
    // each test starts at / with nothing stored (the filters and the results' view persist in localStorage)
    afterEach(async () => {
        const { act, cleanup } = rtl;
        // A test may end with a request still answering (a reload after an action). Its answer lands here, inside
        // act(), rather than later: outside act(), React would render it after the file took the DOM away.
        await act(() => Bun.sleep(5));
        cleanup();
        localStorage.clear();
        history.replaceState(null, '', '/');
    });
    afterAll(() => GlobalRegistrator.unregister());
}

// This module is preloaded for every test file (bunfig.toml), so this runs once, first. react-dom looks for a DOM
// once, when it loads, and without one notices a text field's changes only on key presses (its old IE fallback). A
// test file's own imports can't register one in time: Bun loads CommonJS packages like react-dom before any module
// of the file runs. So react-dom is loaded here, with the DOM registered just for that.

// useDom() cleans up after each test itself, and the server's tests have nothing to clean
process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
// tells React that updates are wrapped in act() (Testing Library does it), so it doesn't warn about them
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
register();
await import('react-dom');
await import('react-dom/client');
// kept for useDom(), so its cleanup starts at once, without an import to wait for
const rtl = await import('@testing-library/react');
await GlobalRegistrator.unregister();
