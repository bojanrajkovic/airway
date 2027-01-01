// Loaded with `node --import` before the server, so instrumentation is registered before any
// dependency loads. The SDK starts only when OTEL_EXPORTER_OTLP_ENDPOINT is set, and reads its
// other settings from the standard OTEL_* variables.
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { hostname } from "node:os";
import { isMainThread, threadId } from "node:worker_threads";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { RuntimeNodeInstrumentation } from "@opentelemetry/instrumentation-runtime-node";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import {
  hostDetector,
  osDetector,
  processDetector,
  resourceAttributesEnvDetector,
  resourceFromAttributes,
  serviceNameEnvDetector,
  type ResourceDetector,
} from "@opentelemetry/resources";
import * as sdkMetrics from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { loadModule, normalizeSync } from "libpg-query";
import {
  ATTR_DB_QUERY_TEXT,
  ATTR_SERVICE_INSTANCE_ID,
  ATTR_SERVICE_VERSION,
  ATTR_URL_QUERY,
  ATTR_VCS_REF_HEAD_REVISION,
} from "./attributes.ts";

/**
 * The HTTP instrumentation skips requests to these health check paths, which would otherwise make
 * up most spans and request metrics.
 */
const PROBE_PATHS = new Set(["/healthz", "/readyz"]);

/**
 * The web app posts its telemetry to these paths. The server doesn't trace these
 * requests, because each batch of telemetry would then create a trace of its own.
 */
const TELEMETRY_PATHS = new Set(["/v1/traces", "/v1/logs"]);

/** Matches the API paths that the web app calls. */
const WEB_API_PATH = /^\/(?:trpc|recordings)\//v;

const getPath = (request: IncomingMessage): string =>
  new URL(request.url ?? "/", "http://localhost").pathname;

/** Replaces each literal in `sql` with `$1`, `$2`, and so on. Returns "" for invalid SQL. */
function normalizeSql(sql: string): string {
  try {
    return normalizeSync(sql);
  } catch {
    return "";
  }
}

/** Loads the SQL parser's WebAssembly module, then returns the instrumentations. */
export async function createInstrumentations(): Promise<
  [HttpInstrumentation, UndiciInstrumentation, PgInstrumentation, RuntimeNodeInstrumentation]
> {
  await loadModule();

  return [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (request) =>
        PROBE_PATHS.has(getPath(request)) || TELEMETRY_PATHS.has(getPath(request)),
      // The web app's API calls continue the browser's trace. Every other request starts a new trace,
      // because a caller such as an MCP client can send a traceparent from a trace that airway never
      // receives. Deleting the header here works because the instrumentation reads it after this hook.
      startIncomingSpanHook: (request) => {
        if (!WEB_API_PATH.test(getPath(request))) {
          delete request.headers["traceparent"];
        }

        return {};
      },
      // Query strings are noisy and don't help debugging.
      requestHook: (span) => {
        span.setAttribute(ATTR_URL_QUERY, "");
      },
      // airway's outbound requests use fetch, which the undici instrumentation covers.
      disableOutgoingRequestInstrumentation: true,
    }),
    // Traces fetch calls, such as the JWKS fetch behind token checks.
    new UndiciInstrumentation(),
    new PgInstrumentation({
      // The instrumentation sets db.query.text to the raw SQL before this hook runs.
      requestHook: (span, { query }) => {
        span.setAttribute(ATTR_DB_QUERY_TEXT, normalizeSql(query.text));
      },
    }),
    new RuntimeNodeInstrumentation(),
  ];
}

/**
 * Returns this thread's `service.instance.id`: the host name, plus `/worker-<threadId>` in a worker
 * thread. Each worker loads this preload and exports its own telemetry, so the ID separates a worker's
 * runtime metrics from the main thread's.
 */
export function getServiceInstanceId(thread = { isMainThread, threadId }): string {
  return thread.isMainThread ? hostname() : `${hostname()}/worker-${String(thread.threadId)}`;
}

/**
 * Lists NodeSDK's default resource detectors minus `serviceInstanceIdDetector`. That detector sets
 * `service.instance.id` to a random UUID. Detected attributes override the resource passed to
 * NodeSDK, so the UUID would replace the ID that `getServiceInstanceId()` returns, and every restart
 * would start new series. The two env detectors read `OTEL_RESOURCE_ATTRIBUTES` and
 * `OTEL_SERVICE_NAME`.
 */
export const resourceDetectors: ResourceDetector[] = [
  processDetector,
  hostDetector,
  osDetector,
  resourceAttributesEnvDetector,
  serviceNameEnvDetector,
];

/**
 * Changes how the SDK aggregates two sets of instruments:
 *
 * - Every histogram uses exponential buckets. They adapt to the recorded values, so the code that
 *   creates a histogram leaves its bucket boundaries unset.
 * - The SDK drops the pg instrumentation's connection metrics, because pool-metrics.ts reports metrics
 *   with the same names.
 */
export const views: sdkMetrics.ViewOptions[] = [
  {
    instrumentType: sdkMetrics.InstrumentType.HISTOGRAM,
    aggregation: { type: sdkMetrics.AggregationType.EXPONENTIAL_HISTOGRAM },
  },
  {
    meterName: "@opentelemetry/instrumentation-pg",
    instrumentName: "db.client.connection.*",
    aggregation: { type: sdkMetrics.AggregationType.DROP },
  },
];

/**
 * Loads node:http and pg with `require`. The instrumentations patch a module only when code calls
 * `require` for it, and the bundle loads both modules with ESM imports.
 */
function requireInstrumented(): void {
  const require = createRequire(import.meta.url);
  require("node:http");
  require("pg");
}

async function startSdk(): Promise<void> {
  // airway logs to stdout, not over OTLP.
  process.env["OTEL_LOGS_EXPORTER"] ??= "none";
  // airway reads traceparent headers. It ignores baggage headers, because any caller can set them.
  process.env["OTEL_PROPAGATORS"] ??= "tracecontext";
  // With the default sampler, a caller could hide an API call by marking the traceparent as not
  // sampled.
  process.env["OTEL_TRACES_SAMPLER"] ??= "always_on";
  const started = new NodeSDK({
    serviceName: "airway",
    resourceDetectors,
    // The image sets both variables. A deployment's OTEL_RESOURCE_ATTRIBUTES overrides them.
    resource: resourceFromAttributes({
      [ATTR_SERVICE_VERSION]: process.env["AIRWAY_VERSION"] ?? "dev",
      [ATTR_VCS_REF_HEAD_REVISION]: process.env["AIRWAY_GIT_SHA"] ?? "dev",
      [ATTR_SERVICE_INSTANCE_ID]: getServiceInstanceId(),
    }),
    views,
    // The main thread handles every HTTP request and database query, so a worker needs only the
    // runtime metrics.
    instrumentations: isMainThread
      ? await createInstrumentations()
      : [new RuntimeNodeInstrumentation()],
  });
  started.start();

  if (isMainThread) {
    requireInstrumented();
  }

  // The exporters' timers don't hold the process open, so the event loop empties once main.ts has
  // closed everything else. Flush at that point, because every span has ended.
  process.once("beforeExit", () => {
    void started.shutdown();
  });
}

// Runs last, so startSdk reads module constants after they're initialized.
if ((process.env["OTEL_EXPORTER_OTLP_ENDPOINT"] ?? "") !== "") {
  await startSdk();
}
