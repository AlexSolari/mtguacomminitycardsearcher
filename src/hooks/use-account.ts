import type { AuthState } from '@/shared/account';
import { useLoader } from '@/hooks/use-loader';
import { fetchAuth } from '@/lib/account-api';

// Who's signed in: undefined while asking, null if the server couldn't be reached.
export const useAccount = (): AuthState | null | undefined =>
    useLoader(fetchAuth, []);
