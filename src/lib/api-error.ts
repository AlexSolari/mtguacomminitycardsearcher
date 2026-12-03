// How the browser handles a failed account, lists or watches request (lib/account-api.ts).

export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string | null
    ) {
        super(code ?? `HTTP ${status}`);
    }
}

// What a failed request says when the server itself couldn't be reached or failed.
export const SERVER_ERROR =
    'Не вдалося зв’язатися із сервером. Спробуйте ще раз трохи згодом.';

// An expired session (401) reloads the page to sign in again; anything else is for the caller to show. Only a 401:
// a 403 would reload in a loop (ADR 0012).
export function reloadIfSignedOut(err: unknown): boolean {
    if (!(err instanceof ApiError && err.status === 401)) return false;
    location.reload();
    return true;
}

// What a failure says: `messages`' text for the error code the server sent, else SERVER_ERROR.
export function errorText(
    err: unknown,
    messages: Partial<Record<string, string>> = {}
): string {
    return err instanceof ApiError &&
        err.code !== null &&
        Object.hasOwn(messages, err.code)
        ? messages[err.code]!
        : SERVER_ERROR;
}
