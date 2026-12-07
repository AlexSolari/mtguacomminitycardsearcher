import { afterEach, beforeEach, spyOn, type Mock } from 'bun:test';

export type FetchCall = {
    url: string;
    method: string;
    body: unknown; // parsed JSON; undefined without a body
    signal: AbortSignal | undefined;
};
type Handler = (call: FetchCall) => Response | Promise<Response>;

const notFound: Handler = () => new Response(null, { status: 404 });

// Call at the top of a browser test file: in each test, fetch answers with what `respond` sets (a 404 until then),
// and records every call in `calls`.
export function fakeFetch() {
    const calls: FetchCall[] = [];
    let handler = notFound;
    let spy: Mock<typeof fetch>;
    beforeEach(() => {
        calls.length = 0;
        handler = notFound;
        spy = spyOn(globalThis, 'fetch').mockImplementation((async (
            input: string | URL | Request,
            init?: RequestInit
        ) => {
            const call: FetchCall = {
                url: String(input),
                method: init?.method ?? 'GET',
                body:
                    init?.body === undefined || init.body === null
                        ? undefined
                        : JSON.parse(String(init.body)),
                signal: init?.signal ?? undefined
            };
            calls.push(call);
            return handler(call);
        }) as typeof fetch);
    });
    afterEach(() => spy.mockRestore());
    return {
        calls,
        respond(next: Handler) {
            handler = next;
        }
    };
}

export const json = (body: unknown, status = 200) =>
    Response.json(body, { status });

// A streamed response the test writes to piece by piece, as /api/search streams NDJSON. Aborting `signal` breaks
// the stream, as it does a real fetch's.
export function streamed(signal?: AbortSignal) {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
        start(c) {
            controller = c;
        }
    });
    const encoder = new TextEncoder();
    let open = true;
    signal?.addEventListener('abort', () => {
        if (!open) return;
        open = false;
        controller.error(new DOMException('aborted', 'AbortError'));
    });
    return {
        response: new Response(body, {
            headers: { 'Content-Type': 'application/x-ndjson' }
        }),
        write(text: string) {
            if (open) controller.enqueue(encoder.encode(text));
        },
        end() {
            if (!open) return;
            open = false;
            controller.close();
        }
    };
}
