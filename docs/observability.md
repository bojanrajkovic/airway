# Observability

The server writes logs to stdout and sends traces and metrics to an OTLP endpoint. Where they go from there is up to the deployment. Logs carry the trace and span IDs, so a log line links to its trace.

```mermaid
flowchart LR
  S[airway server] -- JSON lines on stdout --> L[the platform's log collector]
  S -- OTLP traces and metrics --> C[OTEL_EXPORTER_OTLP_ENDPOINT]
  B[browser] -- OTLP traces and logs --> S
  S -- the browser's traces and logs --> C
```

## Logs

The server logs JSON lines to stdout with pino, through the root logger from `packages/server/src/logger.ts`. Each line includes `service: "airway"` and writes its level as a name, such as `"info"`, so log queries can filter on the level. `LOG_LEVEL` sets the lowest level logged. A line written inside a span also carries `trace_id` and `span_id`.

Code logs an error under one of two fields:

- `err` is a thrown error. For an error from pg or Drizzle, the logger writes only the name, code, constraint, and message of the error and its cause. It omits Drizzle's message and Postgres's `detail`, because both include the row's values. For any other error, it writes the type, message, stack, and cause.
- `error` is a [named outcome](#errors) that the server logs as a failure, such as `{ kind: "lock_unavailable" }`.

Each class logs through a child logger, such as `logger.child({ module: "NotesService" })`, whose `module` is the class name. The code that creates a logger also binds the IDs of the work it's doing, such as the night or the tool's name. A class's `module` matches the first part of its [span names](#span-names), so a search for `NotesService` finds the class's logs and spans.

The `module` isn't a class name in these cases:

- The identity check uses `requireAuthor`.
- `QueryRunner` uses `query`.
- Other code outside a class uses a lowercase area name, such as `trpc`, `mcp`, `http`, or `db`.

`pnpm dev` prints the server's logs through pino-pretty; production logs stay JSON.

## Errors

A method returns a named outcome when its caller handles each result differently. A named outcome is an object with a `kind`, such as `{ kind: "not_found" }`. When the caller doesn't handle a failure, the method throws. airway's own error classes, such as `ConnectionFailed`, extend `Error` and have a `kind` too.

- **The code that returns a named outcome logs it** through the module's child logger, and chooses the level. A routine outcome, such as a night with no data, can go unlogged.
- **Boundaries turn a named outcome into a response and leave the logging to the code that returned it.** The boundaries are tRPC procedures, MCP tools, and middleware.
- **Boundaries catch a thrown error, log it, and return a general error.** A tRPC procedure returns only a [code](server.md#trpc), and an MCP tool returns [`internal_error`](mcp.md#tools). The HTTP app's error handler logs an error that any other route throws.
- **Other code catches an error only to act on it.** For example, the importer logs the error of a night that fails and continues with the next night.

## Telemetry startup

`packages/server/src/instrument.ts` starts the OpenTelemetry SDK. Node loads it with `--import`, before the server, so instrumentation is in place before any dependency loads. The image sets `NODE_OPTIONS=--import=/app/dist/instrument.js`, so every `node` process in the container loads `instrument.js`: the server and any command run by hand, such as `rebuild`. `pnpm dev` passes the source file to `--import`. To run the built server outside the image, pass the option yourself: `node --import ./dist/instrument.js dist/main.js`.

The SDK starts only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. It reads the standard `OTEL_*` variables itself. airway sets three defaults:

- `OTEL_LOGS_EXPORTER` is `none`, because logs go to stdout.
- `OTEL_TRACES_SAMPLER` is `always_on`, so the server records a request even when its `traceparent` header is marked as not sampled.
- `OTEL_PROPAGATORS` is `tracecontext`, so airway reads `traceparent` headers and ignores `baggage` headers.

Every span and metric from the server has `service.name` set to `airway`, `service.version` from `AIRWAY_VERSION`, and `vcs.ref.head.revision` from `AIRWAY_GIT_SHA`. The image sets both variables, and both default to `dev` outside the image. `service.instance.id` is the host name on the main thread and `<host>/worker-<threadId>` in an ingest worker, so each worker's runtime metrics form their own series. Attributes in a deployment's `OTEL_RESOURCE_ATTRIBUTES` take precedence. Setting `service.instance.id` there overrides the computed ID on every thread and merges the workers' series into one, so leave it unset.

## Browser telemetry

The browser posts OTLP to `/v1/traces` and `/v1/logs` on airway's own origin, and the server forwards it to `OTEL_EXPORTER_OTLP_ENDPOINT`. Only the server connects to the collector, so the collector can stay on a private network. For each request, the server:

1. Checks who sent it ([Auth](auth.md)).
2. Rejects a body over 1 MiB.
3. Adds the headers in `OTEL_EXPORTER_OTLP_HEADERS`. An API key in those headers never reaches the browser.
4. Forwards the body unchanged.

Browser telemetry is on when the server has an OTLP endpoint. The server then adds a `<meta name="traceparent">` tag to the web app's page. The tag contains the trace context of the request for that page. The browser sends telemetry only when the page has the tag. Its `service.name` is `airway-web`, and [Web](web.md#telemetry) describes what it sends.

Browsers can't send OTLP over gRPC, and the server doesn't translate between protocols. When `OTEL_EXPORTER_OTLP_PROTOCOL` is `grpc`, browser telemetry is off and the server logs a warning at startup. To forward browser telemetry, the server reads only the three `OTEL_*` variables in [Configuration](configuration.md). It ignores the variables for a single signal, such as `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`.

When the collector responds with an error status, the server logs a warning and returns the same status. When the collector is unreachable or responds with a redirect, the server logs a warning and returns 502.

## Traces

A request to `/trpc` or `/recordings` continues the trace in its `traceparent` header, so an API call's server spans join the browser's trace. On every other path, the server ignores the header and starts a new trace. An MCP client can send its own `traceparent`, but airway's collector never receives the client's spans. Continuing that trace would leave it incomplete.

The server sends a span for each inbound request, except kubelet probes (`/healthz` and `/readyz`) and the browser's telemetry (`/v1/traces` and `/v1/logs`). The span is named after the method and the route template, such as `GET /trpc/*`, so you can filter traces by route. Requests for the web app's pages match the fallback route, `/*`. Every span's `url.query` is blank, because query strings are noisy and don't help debugging.

Each Postgres query has a span with its SQL text, so you can find a slow query by its text. The server replaces every literal in the text with `$1`, `$2`, and so on, so the values in SQL that a person or an agent writes aren't recorded. When the SQL doesn't parse, the span's SQL text is blank. Bound values are never recorded.

```
typed:     select night, ahi from nights where ahi > 5
recorded:  select night, ahi from nights where ahi > $1
```

To run a class method in a span, add the `@Traced()` decorator. The method sets attributes on the span that `getCurrentSpan()` returns:

```ts
import { ATTR_AIRWAY_LINK_CODE } from "../attributes.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";

export class LinkStore {
  @Traced()
  async resolve(code: string): Promise<ShortLinkTarget | LinkMissing> {
    getCurrentSpan().setAttribute(ATTR_AIRWAY_LINK_CODE, code);

    return (await this.stored(code)) ?? { kind: "not_found" };
  }
}
```

In a plain function, or in a closure passed to tRPC, Hono, or piscina, use `inSpan` or `inSpanAsync`. Each one runs a callback in a span and passes the span to it.

The decorator and the helpers end a span the same way:

- A `sql_error`, `timeout`, or `file_changed` outcome marks the span failed, and `error.type` is the outcome's `kind`.
- Any other outcome, such as `cancelled` or `not_found`, leaves the span's status unset, because most of them are expected results. Code that returns another kind of failure marks its span itself, as the notes migration does.
- A thrown error marks the span failed, and the span records the error's message and stack. For an error that Drizzle wrapped, the span records the original error, because Drizzle's message includes the row's values.

For a thrown error, `error.type` is the error's `kind` if it has one, `unavailable` if the database is unavailable, and otherwise the error's class name, such as `TypeError`. The database is unavailable when it refuses or loses the connection, or when a standby cancels a query to keep up with the primary. When a night fails to import, the spans of the import pass and the poll have `error.type` set to `nights_failed`.

The decorator and the helpers never log; see [Errors](#errors).

### Span names

A span that `@Traced()` opens in a class method is named `Class.method`, such as `NotesService.add`. Function spans are named after their function, such as `requireAuthor` for the identity check and `writeNight` for the night write.

The tRPC and MCP spans follow OpenTelemetry's naming conventions instead. A tRPC span's name is `trpc.` followed by the procedure's path, such as `trpc.notes.add`. An MCP span's name is `tools/call` followed by the tool's name, such as `tools/call run_query`.

### Attribute keys

Every attribute key that the server sets on a span, a span event, a metric, or the resource is a constant in `packages/server/src/attributes.ts`. Prometheus labels, alert rules, and dashboards match the keys, so don't change a constant's string. A test that checks a key uses the literal string, not the constant, so the test fails when the constant's string changes.

A constant's name is `ATTR_` followed by the key in upper case, with each dot replaced by an underscore: `airway.ingest.poll.outcome` becomes `ATTR_AIRWAY_INGEST_POLL_OUTCOME`. `@opentelemetry/semantic-conventions` names its constants in the same format.

For a standard OpenTelemetry key, re-export the package's constant when its main entry point exports it. When only the package's `incubating` entry point exports the key, such as `gen_ai.tool.name`, copy the key as a string constant. A minor release can make breaking changes to that entry point, so the package's README recommends copying from it.

For a key with a variable last part, such as `airway.skipped.<reason>`, the constant is a function that takes the last part and returns the key.

### Worker traces

Each ingest worker exports its own spans. The main thread passes its trace context to the worker with the night's files, as the diagram in [Ingest workers](ingest.md#ingest-workers) shows. The worker's `computeNight` span is a child of the main thread's `IngestWorkers.compute` span, so a night's spans join the caller's trace.

### Sampling ingest traces

Ingest polls the CPAP data folder every 5 minutes, and every poll sends a trace, idle ones included. Each trace's root span is `Poller.poll`, with `airway.ingest.poll.outcome` set to `ok`, `failed`, `waiting`, `skipped`, `version_mismatch`, or `derived_empty`. An idle poll's trace contains the scan and readiness spans under `Importer.importFolder`. When every file's ctime changes, one poll reads every header and the next hashes every file, so their traces have a span per file. With a long history, each of those traces has thousands of spans.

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

airway's own metrics are named `airway.<area>.<name>`, such as `airway.ingest.last_success`, with [semconv units](https://opentelemetry.io/docs/specs/semconv/general/metrics/#instrument-units) (`s`, `By`, `{night}`). Their attributes never carry values from the data, because each distinct value starts a new time series.

Record metrics with the classes in `packages/server/src/metrics.ts`, and record ingest metrics on the main thread. A counter recorded in a worker would split into one series per thread and reset when the worker restarts.

`IngestWorkers` records each night's total duration and how long the night waited for a worker:

| Metric | Type | Attributes | What it measures |
|---|---|---|---|
| `airway.ingest.night.duration` | histogram, `s` | `outcome` | Time from asking the pool for a night to its result |
| `airway.ingest.queue.duration` | histogram, `s` | none | Time a night waited for a free worker, computed as the night's duration minus the sum of its step durations |

If the queue wait grows during a rebuild, raise `AIRWAY_INGEST_WORKERS`.

`Importer` records metrics for each night's computation and for each import pass:

| Metric | Type | Attributes | What it measures |
|---|---|---|---|
| `airway.ingest.rows` | counter, `{row}` | `airway.table`: `segments`, `sessions`, `events`, `disconnections`, `adjustments`, `samples`, `breaths` | Rows computed |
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
