# Observability

The server writes logs to stdout and sends traces and metrics to an OTLP endpoint. Where they go from there is up to the deployment. Logs carry the trace and span IDs, so a log line links to its trace.

```mermaid
flowchart LR
  S[airway server] -- JSON lines on stdout --> L[the platform's log collector]
  S -- OTLP traces and metrics --> C[OTEL_EXPORTER_OTLP_ENDPOINT]
```

## Logs

The server logs JSON lines to stdout with pino, through the root logger from `packages/server/src/logger.ts`. Each line includes `service: "airway"` and writes its level as a name, such as `"info"`, so log queries can filter on the level. `LOG_LEVEL` sets the lowest level logged. A line written inside a span also carries `trace_id` and `span_id`.

Code logs an error under one of two fields:

- `err` is a thrown error. For an error from pg or Drizzle, the logger writes only the name, code, constraint, and message of the error and its cause. It omits Drizzle's message and Postgres's `detail`, because both include the row's values. For any other error, it writes the type, message, stack, and cause.
- `error` is a [named outcome](#errors) that the server logs as a failure, such as `{ kind: "lock_unavailable" }`.

Each class logs through a child logger, such as `logger.child({ module: "NotesService" })`, whose `module` is the class name. The identity check's `module` is `requireAuthor`, the middleware that runs the check. The tRPC logger's `module` is `trpc`, the MCP logger's is `mcp`, and the HTTP logger's is `http`. Other code uses a lowercase name for its area, such as `db`. The code that creates a logger also binds the IDs of the work it's doing, such as the night or the tool's name. A class's `module` matches the first part of its [span names](#span-names), so a search for `NotesService` finds the class's logs and spans.

`pnpm dev` prints the server's logs through pino-pretty; production logs stay JSON.

## Errors

A method returns a named outcome when its caller handles each result differently. A named outcome is an object with a `kind`, such as `{ kind: "not_found" }`. When the caller doesn't handle a failure, the method throws. airway's own error classes, such as `ConnectionFailed`, extend `Error` and have a `kind` too.

- **The code that returns a named outcome logs it** through the module's child logger, and chooses the level. A routine outcome, such as a night with no data, can go unlogged.
- **Boundaries turn a named outcome into a response and leave the logging to the code that returned it.** The boundaries are tRPC procedures, MCP tools, and middleware.
- **Boundaries catch a thrown error, log it, and return a general error.** A tRPC procedure returns only a [code](server.md#trpc), and an MCP tool returns [`internal_error`](mcp.md#tools). The HTTP app's error handler logs an error that any other route throws.
- **Other code catches an error only to act on it.** For example, the importer logs the error of a night that fails and continues with the next night.

## Telemetry startup

`packages/server/src/instrument.ts` starts the OpenTelemetry SDK. Node loads it with `--import`, before the server, so instrumentation is in place before any dependency loads. The image sets `NODE_OPTIONS=--import=/app/dist/instrument.js`, so every `node` process in the container loads `instrument.js`: the server and any command run by hand, such as `rebuild`. `pnpm dev` passes the source file to `--import`. To run the built server outside the image, pass the option yourself: `node --import ./dist/instrument.js dist/main.js`.

The SDK starts only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. It reads the standard `OTEL_*` variables itself. airway sets two defaults. OTLP logs are off, because logs go to stdout. Propagators are off, so airway ignores an inbound `traceparent` header and starts its own trace.

Every span and metric carries `service.name` `airway`, `service.version` from `AIRWAY_VERSION`, and `vcs.ref.head.revision` from `AIRWAY_GIT_SHA`. The image sets both variables, and both default to `dev` outside the image. `service.instance.id` is the host name on the main thread and `<host>/worker-<threadId>` in a night worker, so each worker's runtime metrics form their own series. Attributes in a deployment's `OTEL_RESOURCE_ATTRIBUTES` take precedence. Setting `service.instance.id` there overrides the computed ID on every thread and merges the workers' series into one, so leave it unset. The SDK flushes when the event loop empties, which happens after `main.ts` has closed everything at shutdown.

## Traces

The HTTP instrumentation creates a span for each inbound request, except kubelet probes (`/healthz` and `/readyz`). `/readyz` suppresses tracing around its database check, which would otherwise start a root `pg` span on every probe. Every span's `url.query` is blanked, because query strings are noisy and don't help debugging.

The HTTP app records each request's Hono route template, such as `/trpc/*` or `/assets/*`, as `http.route` on the server span and on `http.server.request.duration`. The instrumentation names the span after the method and route, such as `GET /trpc/*`, so you can filter traces by route. Requests for the web app's pages match its fallback route, `/*`. When no route matches, the instrumentation leaves `http.route` unset and names the span after the method alone, such as `GET`.

The instrumentation records a client span for each Postgres query and for each connection taken from a pool. The query's span records the SQL text, which `libpg-query` normalizes the way `pg_stat_statements` does: every literal becomes `$1`, `$2`, and so on. You can find a slow query by its text. The values in SQL that a person types into the SQL view, or that an agent sends, are replaced before the text is recorded. SQL that doesn't parse is recorded blank. Bound values are never recorded.

```
typed:     select night, ahi from nights where ahi > 5
recorded:  select night, ahi from nights where ahi > $1
```

The `@Traced()` decorator runs a class method in a span. The span's name is `Class.method`, such as `LinkStore.resolve`. The decorator reads the class name from the instance each time the method runs, so an inherited method's span has the subclass's name. `@Traced("name")` sets the span's name to `name`. The method can return a plain value, a `Promise`, or another thenable. The span ends when the method returns a plain value, or when the `Promise` or thenable settles. The method sets attributes on the span that `currentSpan()` returns. In a method without `@Traced()`, `currentSpan()` returns the caller's span:

```ts
import { ATTR_AIRWAY_LINK_CODE } from "../attributes.ts";
import { currentSpan, Traced } from "../telemetry.ts";

export class LinkStore {
  @Traced()
  async resolve(code: string): Promise<ShortLinkTarget | LinkMissing> {
    currentSpan().setAttribute(ATTR_AIRWAY_LINK_CODE, code);

    return (await this.stored(code)) ?? { kind: "not_found" };
  }
}
```

Use `inSpan` or `inSpanAsync` in a plain function, or in a closure passed to tRPC, Hono, or piscina. Each helper runs its callback in a span with the name you pass, and passes the span to the callback:

```ts
import { ATTR_AIRWAY_NIGHT } from "../attributes.ts";
import { inSpanAsync } from "../telemetry.ts";

async function loadNight(
  pool: pg.Pool,
  night: Temporal.PlainDate,
): Promise<NightFound | NightMissing> {
  return await inSpanAsync("loadNight", async (span) => {
    span.setAttribute(ATTR_AIRWAY_NIGHT, night.toString());

    return await readNight(pool, night);
  });
}
```

`@Traced` and the helpers end a span the same way:

- When the work returns a `sql_error`, `timeout`, or `file_changed` outcome, or its `Promise` resolves to one, the wrapper sets the span's status to error and `error.type` to the outcome's `kind`.
- When the work returns any other value, including a `cancelled`, `not_found`, or `invalid` outcome, the wrapper leaves the span's status unset. Code that needs to mark its span failed for another outcome sets the span's status and `error.type` itself, as the notes migration does. When a night fails to import, the importer and the poller set their spans' status to error and `error.type` to `nights_failed`.
- When the work throws or its `Promise` rejects, the wrapper sets the span's status to error, records the error's message and stack, sets `error.type`, and rethrows the error. If Drizzle wrapped the error, the wrapper records the original error, because Drizzle's message includes the row's values.

For a thrown error, `error.type` is the name that `errorKind(error)` in `src/db/query.ts` returns. The name is:

- the error's `kind`, if it has one
- `unavailable`, for a failed connection or a Postgres error that means the database is unavailable
- `unavailable`, for a Drizzle statement that failed with a plain `Error`, which pg throws for a dropped connection
- the error's class name, such as `TypeError`, for any other error

The helpers never log; see [Errors](#errors).

### Span names

A span that `@Traced()` opens in a class method is named `Class.method`, such as `NotesService.add`. Function spans are named after their function, such as `requireAuthor` for the identity check and `writeNight` for the night write.

The tRPC and MCP spans follow OpenTelemetry's naming conventions instead. A tRPC span's name is `trpc.` followed by the procedure's path, such as `trpc.notes.add`. An MCP span's name is `tools/call` followed by the tool's name, such as `tools/call run_query`.

### Attribute keys

Every attribute key that the server sets on a span, a span event, a metric, or the resource is a constant in `packages/server/src/attributes.ts`. Prometheus labels, alert rules, and dashboards match the keys, so don't change a constant's string. A test that checks a key uses the literal string, not the constant, so the test fails when the constant's string changes.

A constant's name is `ATTR_` followed by the key in upper case, with each dot replaced by an underscore: `airway.ingest.poll.outcome` becomes `ATTR_AIRWAY_INGEST_POLL_OUTCOME`. `@opentelemetry/semantic-conventions` names its constants in the same format.

For a standard OpenTelemetry key, re-export the package's constant when its main entry point exports it. When only the package's `incubating` entry point exports the key, such as `gen_ai.tool.name`, copy the key as a string constant. A minor release can make breaking changes to that entry point, so the package's README recommends copying from it.

For a key with a variable last part, such as `airway.skipped.<reason>`, the constant is a function that takes the last part and returns the key.

### Worker traces

Each night worker exports its own spans. Worker threads inherit the main thread's `--import` option, so every worker loads the same `instrument.js` preload. In a worker, the preload registers only the Node runtime instrumentation, because the main thread handles every HTTP request and database query.

- **Parent span.** `compute` opens a `NightWorkers.compute` span and puts its W3C `traceparent` in the task. The worker opens a `computeNight` span as that span's child, so a night's spans join the caller's trace.
- **Propagator.** `OTEL_PROPAGATORS=none` makes the global propagator a no-op, so `currentTraceparent` and `contextOf` in `telemetry.ts` call `W3CTraceContextPropagator` directly.
- **Flushing.** A worker exports its spans after each task. On the main thread, the SDK flushes on `beforeExit`, but piscina terminates workers, and a terminated worker never emits `beforeExit`.

### Sampling ingest traces

Ingest polls the CPAP data folder every 5 minutes, and every poll sends a trace, idle ones included. Each trace's root span is `Poller.poll`, with `airway.ingest.poll.outcome` set to `ok`, `failed`, `waiting`, `skipped`, `version_mismatch`, or `derived_empty`. An idle poll's trace contains the scan and readiness spans under `Importer.importFolder`. The first poll after a restart reads every header, and the second hashes every file, so their traces have a span per file. A long history makes that thousands of spans.

Sample those traces in your collector with tail sampling, which keeps or drops each trace whole. Keep these traces:

- every trace whose `Importer.importFolder` span has `airway.ingest.nights_planned` above 0
- every trace whose `airway.ingest.poll.outcome` is anything but `ok`
- a share of the rest

## Metrics

The SDK exports metrics every 60 seconds. Histograms are exponential, so their buckets adapt to the recorded values and instruments leave bucket boundaries unset. Built-in metrics come from the instrumentations:

- `http.server.request.duration` for inbound requests, except probes
- `db.client.operation.duration` for queries
- `rpc.server.call.duration` for each tRPC procedure, by procedure and error type ([Server](server.md#trpc))
- `mcp.server.operation.duration` for each MCP tool call, by tool and error type ([MCP](mcp.md#tools))
- the Node runtime's event loop delay and utilization, heap, and GC

`createPools` reports three metrics for each pool, and sets `db.client.connection.pool.name` to `write`, `api`, or `agent`:

- `db.client.connection.count`, by `db.client.connection.state`
- `db.client.connection.pending_requests`
- `db.client.connection.max`

The pg instrumentation reports these metrics too. It adds the change since its previous reading of the connections, but all pools share that one reading, so its counts for each pool are wrong. A view in `instrument.ts` drops the instrumentation's connection metrics.

airway's own metrics are named `airway.<area>.<name>`, such as `airway.ingest.last_success`, with [semconv units](https://opentelemetry.io/docs/specs/semconv/general/metrics/#instrument-units) (`s`, `By`, `{night}`). Their attributes never carry values from the data, because each distinct value starts a new time series.

Each ingest metric is a private field of the class that records it. Those classes record on the main thread, because a counter recorded in a worker would split into one series per thread and reset when the worker restarts. Each attribute has a small, fixed set of values.

`NightWorkers` records each night's total duration and how long the night waited for a worker:

| Metric | Type | Attributes | What it measures |
|---|---|---|---|
| `airway.ingest.night.duration` | histogram, `s` | `outcome` | Time from asking the pool for a night to its result |
| `airway.ingest.queue.duration` | histogram, `s` | none | Time a night waited for a free worker, computed as the night's duration minus the sum of its step durations |

If the queue wait grows during a rebuild, raise `AIRWAY_INGEST_WORKERS`.

`Importer` records metrics for each night's computation and for each import pass:

| Metric | Type | Attributes | What it measures |
|---|---|---|---|
| `airway.ingest.rows` | counter, `{row}` | `airway.table`: `segments`, `sessions`, `events`, `samples`, `breaths` | Rows computed |
| `airway.ingest.files_read` | counter, `{file}` | `airway.file.kind` (`brp`, `pld`, `eve`), `outcome` (`ok`, `error`), and `airway.file.checksum` (`match`, `mismatch`, `unchecked`) when `outcome` is `ok` | BRP, PLD, and EVE files read |
| `airway.ingest.step.duration` | histogram, `s` | `airway.ingest.step`: `segments`, `events`, `samples`, `breaths` | Time each step of a night took |
| `airway.ingest.import.duration` | histogram, `s` | `outcome` | Time one import pass took |
| `airway.ingest.nights_unused` | gauge, `{night}` | none | Nights in the last pass that STR.edf marks unused |
| `airway.ingest.write.duration` | histogram, `s` | `airway.ingest.write` (`night`, `str`), `outcome` | Time one database write took |
| `airway.ingest.percentiles.duration` | histogram, `s` | `outcome` | Time one recompute of the period percentiles took |

`Poller` records one gauge. An alert can fire when the gauge's value falls too far behind the current time, or when the gauge stops reporting because the process died.

| Metric | Type | Attributes | What it measures |
|---|---|---|---|
| `airway.ingest.last_success` | gauge, `s` | none | Unix time of the last poll that read STR.edf and imported every planned night. Only an `ok` poll updates it |

`CounterMetric`, `GaugeMetric`, and `HistogramMetric` each wrap one OpenTelemetry instrument. A metric creates its instrument the first time it records a value, so code can build a metric before the SDK starts. If a metric records a value before the SDK starts, it creates a no-op instrument and reuses that instrument, which discards every value. Two metrics with the same meter, name, type, and unit record to one series.

The type parameter lists the attributes that a metric takes, so the compiler reports a wrong or missing key:

```ts
export class Importer {
  private readonly importDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: "airway/ingest",
    name: "airway.ingest.import.duration",
    description: "Time one import pass took, by outcome.",
    unit: "s",
  });
}
```
