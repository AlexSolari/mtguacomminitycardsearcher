import { useSyncExternalStore } from 'react';
import { onNavigate } from '@/lib/navigation';

// The address's path, kept current as pages navigate (navigate()) and the browser goes back or forward.
export const usePathname = () =>
    useSyncExternalStore(onNavigate, () => location.pathname);
