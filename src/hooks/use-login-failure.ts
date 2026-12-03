import { useEffect, useState } from 'react';
import type { LoginFailure } from '@/shared/account';

const REASONS: Record<LoginFailure, true> = {
    cancelled: true,
    expired: true,
    failed: true,
    'no-username': true,
    banned: true,
    busy: true
};

// Why the sign-in that sent the user back here failed (`?login=<reason>`), or null. Read once, then dropped from the
// address bar so a reload doesn't show it again. Only a reason we know: the address is anyone's to edit, and
// `?login=constructor` would otherwise find Object's own properties.
export function useLoginFailure(): LoginFailure | null {
    const [reason] = useState(() => {
        const sent = new URLSearchParams(location.search).get('login');
        return sent !== null && Object.hasOwn(REASONS, sent)
            ? (sent as LoginFailure)
            : null;
    });
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        if (!params.has('login')) return;
        params.delete('login');
        const query = params.toString();
        history.replaceState(
            null,
            '',
            query ? `${location.pathname}?${query}` : location.pathname
        );
    }, []);
    return reason;
}
