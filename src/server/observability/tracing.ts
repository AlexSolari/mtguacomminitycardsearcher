import {
    context,
    propagation,
    SpanKind,
    SpanStatusCode,
    trace,
    type Attributes,
    type Context,
    type Span
} from '@opentelemetry/api';

// A no-op until instrumentation.ts registers an SDK.
export const tracer = trace.getTracer('searcher');

// The context in the request's `traceparent` header, so a server span joins Railway's edge trace; Bun.serve has no
// hooks for the SDK to read it (ADR 0005). No header gives the active context, i.e. a new trace.
export function requestContext(req: Request): Context {
    const carrier: Record<string, string> = {};
    req.headers.forEach((value, key) => (carrier[key] = value));
    return propagation.extract(context.active(), carrier);
}

export type SpanOutcome = {
    status?: number; // the HTTP status, recorded; 5xx marks the span as an error
    error?: unknown; // marks the span as an error, unless `signal` has aborted
    signal?: AbortSignal; // the caller's: once it aborts, a failure is the caller giving up, not ours
};

// Records how the span's work ended, then ends it. A caller giving up is an `aborted` event, not an error (ADR 0005).
export function endSpan(
    span: Span,
    { status, error, signal }: SpanOutcome = {}
): void {
    if (status !== undefined) {
        span.setAttribute('http.response.status_code', status);
        if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    }
    if (signal?.aborted) span.addEvent('aborted');
    else if (error !== undefined) {
        span.recordException(
            error instanceof Error ? error : new Error(String(error))
        );
        span.setStatus({ code: SpanStatusCode.ERROR });
    }
    span.end();
}

export function withSpan<T>(
    name: string,
    kind: SpanKind,
    attributes: Attributes,
    fn: (span: Span) => Promise<T>,
    {
        statusOf,
        signal
    }: {
        statusOf?: (result: T) => number | undefined;
        signal?: AbortSignal;
    } = {}
): Promise<T> {
    return tracer.startActiveSpan(name, { kind, attributes }, async (span) => {
        try {
            const result = await fn(span);
            endSpan(span, { status: statusOf?.(result) });
            return result;
        } catch (error) {
            endSpan(span, { error, signal });
            throw error;
        }
    });
}

// Running totals on a span, e.g. a search's cache hits across all its shop lookups. An attribute can only be set,
// not added to, so the counts are kept here (ADR 0005).
const counts = new WeakMap<Span, Record<string, number>>();

export function countOnActiveSpan(attribute: string): void {
    const span = trace.getActiveSpan();
    if (span) countOnSpan(span, attribute);
}

export function countOnSpan(span: Span, attribute: string): void {
    let spanCounts = counts.get(span);
    if (!spanCounts) counts.set(span, (spanCounts = {}));
    spanCounts[attribute] = (spanCounts[attribute] ?? 0) + 1;
    span.setAttribute(attribute, spanCounts[attribute]);
}
