import type { AuthState } from '@/shared/account';
import { useLoader } from '@/hooks/use-loader';
import { fetchAuth } from '@/lib/account-api';

// Kept for the document's life, so switching account tabs doesn't ask again (and flash the title while it does).
// Signing in or out loads the document again, and so does a request answered 401 (reloadIfSignedOut).
let known: AuthState | undefined;

// Who's signed in: undefined while asking, null if the server couldn't be reached.
export function useAccount(): AuthState | null | undefined {
    const loaded = useLoader(
        known ? null : () => fetchAuth().then((auth) => (known = auth)),
        []
    );
    return known ?? loaded;
}
