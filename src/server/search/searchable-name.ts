import { normalize } from '@/shared/matching';

// The longest card name is 141 characters (ADR 0004).
export const MAX_NAME_LENGTH = 150;
// No card name uses these; injection probes do (ADR 0004).
const NOT_IN_NAMES = /[{}<>$=]/;

// Whether a name could be a card; anything else never reaches the shops (ADR 0004). Searches and card watches both
// check it. `normalize` leaves nothing of a name with nothing searchable ("!!!" would otherwise match every listing).
export function isSearchableName(name: string) {
    return (
        name.length <= MAX_NAME_LENGTH &&
        !NOT_IN_NAMES.test(name) &&
        normalize(name) !== ''
    );
}
