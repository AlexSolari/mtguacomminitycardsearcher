import { useEffect, useRef, useState, type AnimationEvent } from 'react';
import bellUrl from '@/creepy-bell.mp3';
import ART from '@/yawgmoths-vile-offering.jpg';
import { isExactMatch } from '@/shared/matching';
import '@/components/search/mutagenic-growth-easter-egg.css';

// Easter egg: searching Mutagenic Growth, and nothing else, flashes Yawgmoth's Vile Offering (Dominaria,
// Noah Bradley) full screen with a bell, then fades it out. The timeline lives in mutagenic-growth-easter-egg.css.
// The art is the artist's full-size image, bundled: Scryfall's art crop is only 626 px wide.
const CARD = 'Mutagenic Growth';

// The show ends when its animations do (see Jumpscare); this only catches one that never reports it.
const FALLBACK_MS = 5000;
const LOAD_TIMEOUT_MS = 2000; // play anyway if the art is slow to load
const VOLUME = 0.4;

// Started once (when the card is first typed in, or at the search) and reused.
let artLoaded: Promise<unknown> | null = null;
let artReady = false;
const loadArt = () => {
    if (!artLoaded) {
        const img = new Image();
        img.src = ART;
        artLoaded = img.decode().then(
            () => (artReady = true),
            () => {}
        );
    }
    return artLoaded;
};
const waitForArt = () =>
    Promise.race([
        loadArt(),
        new Promise((resolve) => setTimeout(resolve, LOAD_TIMEOUT_MS))
    ]);

let bell: HTMLAudioElement | null = null;
const loadBell = () => {
    if (!bell) {
        bell = new Audio(bellUrl);
        bell.preload = 'auto';
        bell.volume = VOLUME;
    }
    return bell;
};

// only a search for the card alone (a line repeated still counts)
const onlyCard = (names: string[]) =>
    names.length > 0 && names.every((n) => isExactMatch(n, CARD));

// `play(names)` runs the jumpscare when the search is the card alone (ignored while it's running);
// `cardNames` is the list being typed, so the art and sound load before the search.
export function useMutagenicGrowthEasterEgg(cardNames: string[]) {
    const [playing, setPlaying] = useState(false);
    const busy = useRef(false);
    const fallback = useRef<ReturnType<typeof setTimeout>>(undefined);

    const listed = onlyCard(cardNames);
    useEffect(() => {
        if (!listed) return;
        loadArt();
        loadBell();
    }, [listed]);

    const done = () => {
        clearTimeout(fallback.current);
        setPlaying(false);
        busy.current = false;
    };

    const play = async (names: string[]) => {
        if (busy.current || !onlyCard(names)) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
            return;
        busy.current = true;
        // Typing the card in loaded the art, so this usually starts at once, within the click: browsers play
        // sound only then. Waiting for the art (a shared link's search) can cost the sound but keeps it in sync.
        if (!artReady) await waitForArt();
        const audio = loadBell();
        audio.currentTime = 0;
        audio.play().catch(() => {});
        setPlaying(true);
        fallback.current = setTimeout(done, FALLBACK_MS);
    };

    const show = playing ? <Jumpscare onDone={done} /> : null;
    return { play, show };
}

// Calls `onDone` once every animation in it has finished, so the timeline lives only in the CSS.
function Jumpscare({ onDone }: { onDone: () => void }) {
    const onAnimationEnd = (e: AnimationEvent<HTMLDivElement>) => {
        const animations = e.currentTarget.getAnimations({ subtree: true });
        if (animations.every((a) => a.playState === 'finished')) onDone();
    };
    return (
        <div
            className='scare-stage'
            aria-hidden='true'
            onAnimationEnd={onAnimationEnd}
        >
            <img className='scare-art' src={ART} alt='' />
        </div>
    );
}
