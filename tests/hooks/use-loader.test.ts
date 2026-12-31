import { useDom } from '../dom';
import { describe, expect, test } from 'bun:test';
import { act, renderHook } from '@testing-library/react';
import { useLoader } from '@/hooks/use-loader';

useDom();

// A loader whose answers the test gives, one per load.
function setup() {
    const loads: { give: (v: string) => void; fail: () => void }[] = [];
    const load = () =>
        new Promise<string>((give, reject) =>
            loads.push({ give, fail: () => reject(new Error('down')) })
        );
    const hook = renderHook(
        ({ tab, reloads }) => useLoader(load, [tab], undefined, reloads),
        { initialProps: { tab: 'a', reloads: 0 } }
    );
    const settle = (n: number, how: 'fail' | { give: string }) =>
        act(async () =>
            how === 'fail' ? loads[n]!.fail() : loads[n]!.give(how.give)
        );
    return { loads, ...hook, settle };
}

describe('useLoader', () => {
    test('a reload keeps what it has until the new answer comes', async () => {
        const { result, rerender, settle } = setup();
        expect(result.current).toBeUndefined();
        await settle(0, { give: 'first' });
        rerender({ tab: 'a', reloads: 1 });
        expect(result.current).toBe('first');
        await settle(1, { give: 'second' });
        expect(result.current).toBe('second');
    });

    test('loading something else starts from nothing, and an answer to the old load is dropped', async () => {
        const { result, rerender, settle } = setup();
        await settle(0, { give: 'first' });
        rerender({ tab: 'a', reloads: 1 });
        rerender({ tab: 'b', reloads: 1 });
        expect(result.current).toBeUndefined();
        await settle(1, { give: 'late' });
        expect(result.current).toBeUndefined();
        await settle(2, { give: 'b' });
        expect(result.current).toBe('b');
    });

    test('a failed reload is null, and trying again shows it is loading', async () => {
        const { result, rerender, settle } = setup();
        await settle(0, { give: 'first' });
        rerender({ tab: 'a', reloads: 1 });
        await settle(1, 'fail');
        expect(result.current).toBeNull();
        rerender({ tab: 'a', reloads: 2 });
        expect(result.current).toBeUndefined();
    });
});
