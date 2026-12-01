import { beforeEach } from 'bun:test';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
    InMemorySpanExporter,
    SimpleSpanProcessor,
    TracerProvider,
    type ReadableSpan
} from '@opentelemetry/sdk-trace';

// The API's provider and context manager are set once per process, so the first call registers them for every
// later test file; harmless, spans there just collect unread (ADR 0005).
const exporter = new InMemorySpanExporter();
let registered = false;

// Call at the top of a test file: each test starts with no spans, and the returned function lists the ones ended
// since, in the order they ended. The context manager is the one NodeSDK uses, so parents link as in production.
export function captureSpans(): () => ReadableSpan[] {
    if (!registered) {
        registered = true;
        context.setGlobalContextManager(
            new AsyncLocalStorageContextManager().enable()
        );
        trace.setGlobalTracerProvider(
            new TracerProvider({
                spanProcessors: [new SimpleSpanProcessor({ exporter })]
            })
        );
    }
    beforeEach(() => exporter.reset());
    return () => exporter.getFinishedSpans();
}

export const parentOf = (span: ReadableSpan) => span.parentSpanContext?.spanId;
export const idOf = (span: ReadableSpan) => span.spanContext().spanId;
