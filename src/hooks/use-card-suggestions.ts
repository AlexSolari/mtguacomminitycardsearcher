import { useEffect, useState } from 'react';
import { autocompleteCards } from '@/lib/scryfall';

const DELAY_MS = 250;

// Card names that start like `text`, from Scryfall, once typing pauses; the last answer stays until the next one.
export function useCardSuggestions(text: string): string[] {
    const [names, setNames] = useState<string[]>([]);
    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            autocompleteCards(text, controller.signal)
                .then(setNames)
                .catch(() => {});
        }, DELAY_MS);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [text]);
    return names;
}
