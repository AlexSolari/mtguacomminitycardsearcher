// A body from one of our forms (a moderator's decision, an exchange rate, a card and its price); anything bigger
// isn't from our frontend.
export const SMALL_BODY_BYTES = 2048;

// The request's body as text, or null when it's over `maxBytes` (or the read fails). Bytes are counted as they're
// read, since Content-Length can be missing or lie (ADR 0004).
export async function readText(
    req: Request,
    maxBytes: number
): Promise<string | null> {
    if (Number(req.headers.get('content-length') ?? 0) > maxBytes) return null;
    if (!req.body) return '';
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        const reader = req.body.getReader(); // throws if the body was already read
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
                await reader.cancel(); // were it to throw, the catch below gives null all the same
                return null;
            }
            chunks.push(value);
        }
    } catch {
        return null;
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function readJson(
    req: Request,
    maxBytes: number
): Promise<Record<string, unknown> | null> {
    if (!req.headers.get('content-type')?.startsWith('application/json'))
        return null;
    const text = await readText(req, maxBytes);
    if (text === null) return null;
    try {
        const body = JSON.parse(text);
        return typeof body === 'object' && body !== null && !Array.isArray(body)
            ? body
            : null;
    } catch {
        return null;
    }
}
