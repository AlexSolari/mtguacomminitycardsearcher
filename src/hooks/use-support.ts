import { useLoader } from '@/hooks/use-loader';
import type { SupportInfo } from '@/shared/support';

const load = async () => {
    const res = await fetch('/api/support');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const support = (await res.json()) as SupportInfo;
    return support.cardNumber || support.link ? support : null;
};

// Where donations go: undefined while asking, null when there's nowhere or the server couldn't be reached. Not kept
// here: the browser's cache answers the next one to ask.
export const useSupport = () => useLoader(load, []);
