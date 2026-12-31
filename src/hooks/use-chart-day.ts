import {
    useEffect,
    useRef,
    useState,
    type PointerEvent as ReactPointerEvent
} from 'react';
import { nearestIndex } from '@/lib/stats-chart';

// The day a statistics chart's crosshair is on, of `count` (null: none). It snaps to the day nearest the mouse while
// that's over the plot, and moves with ←/→/Home/End while the plot has focus, from the last day. A touched day stays
// after the finger lifts, to be read, until a tap elsewhere or a scroll that starts on the plot.
// Spread `plot` onto the plot's element; `moveDay` handles a key, or returns false when it isn't one of these.
export function useChartDay(count: number) {
    const last = count - 1;
    const [day, setDay] = useState<number | null>(null);
    const ref = useRef<HTMLDivElement>(null);
    const clear = () => setDay(null);

    const showing = day !== null;
    useEffect(() => {
        if (!showing) return;
        // a swipe doesn't focus the plot, so there may be no blur to clear its day
        const onPointerDown = (e: PointerEvent) => {
            if (!ref.current?.contains(e.target as Node)) setDay(null);
        };
        document.addEventListener('pointerdown', onPointerDown);
        return () => document.removeEventListener('pointerdown', onPointerDown);
    }, [showing]);

    const point = (e: ReactPointerEvent<HTMLDivElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        if (box.width > 0)
            setDay(nearestIndex((e.clientX - box.left) / box.width, count));
    };
    const moveDay = (key: string) => {
        const moves: Record<string, (i: number) => number> = {
            ArrowLeft: (i) => i - 1,
            ArrowRight: (i) => i + 1,
            Home: () => 0,
            End: () => last
        };
        const move = moves[key];
        if (!move) return false;
        setDay((i) => Math.min(last, Math.max(0, move(i ?? last))));
        return true;
    };

    const plot = {
        ref,
        onPointerMove: point,
        onPointerDown: point,
        // a finger lifting leaves too, just before the tap's focus, which would show the last day instead
        onPointerLeave: (e: ReactPointerEvent) => {
            if (e.pointerType !== 'touch') clear();
        },
        onPointerCancel: clear, // the browser took the touch, to scroll
        onFocus: () => setDay((i) => i ?? last),
        onBlur: clear
    };
    return { day, plot, moveDay };
}
