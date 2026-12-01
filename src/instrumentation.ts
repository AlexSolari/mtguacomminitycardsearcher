import {
    defaultResource,
    resourceFromAttributes
} from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import {
    BatchSpanProcessor,
    type SpanProcessor
} from '@opentelemetry/sdk-trace';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import * as Sentry from '@sentry/node-core/light';
import { otlpIntegration } from '@sentry/node-core/light/otlp';
import { sentryOtlpTraces } from '@/server/observability/sentry-otlp';

// Loaded with `bun --preload` (see the start script). Each part starts only when its environment variable is set,
// so dev and tests are unaffected: with neither, no SDK starts and the spans created in the code are no-ops.
// No auto-instrumentations: Bun doesn't use what they patch (ADR 0005).

// Every span goes to every configured backend, unsampled (ADR 0005): Railway (OTEL_EXPORTER_OTLP_*) and Sentry
// (SENTRY_DSN). The Sentry exporter also sends any OTEL_EXPORTER_OTLP_HEADERS, so no Railway credential goes there.
const spanProcessors: SpanProcessor[] = [];
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT)
    spanProcessors.push(
        new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })
    );
if (process.env.SENTRY_DSN)
    spanProcessors.push(
        new BatchSpanProcessor({
            exporter: new OTLPTraceExporter(
                sentryOtlpTraces(process.env.SENTRY_DSN)
            )
        })
    );

// Shared by Sentry's errors and the spans' resource, so traces and errors filter by the same environment.
const environment =
    process.env.RAILWAY_ENVIRONMENT_NAME ??
    process.env.NODE_ENV ??
    'development';
const release = process.env.RAILWAY_GIT_COMMIT_SHA;

// OTLP has no environment or release of its own; they're resource attributes (ADR 0005).
const otel = spanProcessors.length
    ? new NodeSDK({
          serviceName: process.env.RAILWAY_SERVICE_NAME ?? 'searcher',
          resource: defaultResource().merge(
              resourceFromAttributes({
                  'deployment.environment.name': environment,
                  'sentry.environment': environment,
                  ...(release ? { 'service.version': release } : {})
              })
          ),
          spanProcessors
      })
    : undefined;
otel?.start();

// Sentry's light SDK, which leaves tracing to the NodeSDK above instead of registering its own provider.
// otlpIntegration only links errors to the active OTel span's trace; the spans themselves go out through the
// processor above. No sendDefaultPii or includeLocalVariables: AGENTS.md rules out sending client IPs anywhere, and
// the search route's locals hold them.
if (process.env.SENTRY_DSN) {
    Sentry.init({
        dsn: process.env.SENTRY_DSN,
        environment,
        release,
        integrations: [otlpIntegration({ setupOtlpTracesExporter: false })]
    });
}

// Flush the last batches before a redeploy's exit (ADR 0005). Handling SIGTERM replaces the default exit, so the
// handler has to exit itself.
if (otel || Sentry.isInitialized()) {
    process.once('SIGTERM', () => {
        Promise.allSettled([otel?.shutdown(), Sentry.close(2000)]).finally(() =>
            process.exit(0)
        );
    });
}
