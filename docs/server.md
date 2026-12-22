# Server

The server in `packages/server` is one Node process, a Hono app that serves the API and the built web app. `src/main.ts` is the entry point, and Rolldown bundles it to `dist/main.js`. Rolldown bundles the telemetry preload, `src/instrument.ts`, on its own to `dist/instrument.js`, and `node --import` runs the preload first ([Observability](observability.md#telemetry-startup)).

## Startup and shutdown

`main.ts` reads its command-line arguments before it loads the config:

- With no argument, it starts the server.
- `rebuild` runs the rebuild command with the remaining arguments and exits with its code ([Ingest](ingest.md#rebuild-command)). The command builds `CoreModule`, `DbModule`, `NightWorkers`, and `IngestModule`, but starts only the night workers.
- With any other argument, it writes the usage line `main.js [rebuild [--allow-dropped-nights]]` to stderr and exits with code 2.

```mermaid
flowchart TD
  core["CoreModule: config, logger, clock, CPAP data folder"]
  db["DbModule: write pool, runners, migrator"]
  night["NightWorkers"]
  ingest["IngestModule"]
  links["LinksModule"]
  history["HistoryModule"]
  notes["NotesModule"]
  web["WebChannel"]
  mcp["McpChannel"]
  ready["ReadinessCheck"]
  app["createApp"]
  core --> db & night & ingest & links & history & notes & web & mcp & app
  db -- "write pool" --> ingest & links & history & notes
  db -- "api runner, write pool" --> web
  db -- "agent runner, write pool" --> mcp
  night --> ingest
  links & history & notes --> web & mcp
  web & mcp --> app
  db -- "read server check, migrator" --> ready
  night & ingest --> ready
  ready --> app
  subgraph worker["each worker thread"]
    wlogger["logger"] --> compute["NightComputation"]
    wfolder["CpapFolder"] --> compute
  end
  night -. "night task" .-> compute
```

`Server.fromConfig` builds `CoreModule`, `DbModule`, `NightWorkers`, and `IngestModule`. The `Server` constructor takes those modules and builds the rest. The `/readyz` tests pass their own modules to the constructor, so they run the same readiness checks and the same `start()` as production.

In the diagram, a solid arrow means "is passed to". The dotted arrow is the night task that `NightWorkers` sends to a worker thread. Each worker thread builds its own logger and `CpapFolder`.

`start()` starts the night workers, the HTTP listener, the notes migrations, and ingest, in that order. `/healthz` returns 200 as soon as the listener starts. `/readyz` returns 503 until every [readiness](#readiness) check passes. On SIGTERM or SIGINT, `main.ts` disposes the server, which shuts down in this order:

1. Stops ingest.
2. Stops the notes migration retries.
3. Closes the HTTP listener.
4. Stops the night workers.
5. Closes the database pools.

The notes migrations ([Notes](notes.md#migrations)) and ingest ([Ingest](ingest.md#startup)) run at the same time, because `derived` doesn't depend on `notes`. Both acquire airway's advisory lock, so only one of them runs its locked steps at a time. Ingest reads `derived.meta` without the lock, so a migration never delays ingest's check that `derived` is current. The migrator retries a failed run after 2 minutes. When a run fails with `unknown_migration`, the migrator stops retrying and logs an error, because a person has to deploy the newer image again.

Disposing the server waits for a migration, poll, or rebuild in flight. A rebuild can outlast Kubernetes' termination grace period, and Kubernetes then ends it with SIGKILL. Killing a rebuild is safe, because the rebuild swaps in its tables only at its last step. The next pod starts the rebuild over.

### Readiness

`GET /readyz` returns 200 `{"status":"ready"}` once every check passes, and 503 otherwise. A 503's body lists each check that hasn't passed:

```json
{ "status": "not_ready", "reasons": [{ "kind": "notes_migrating" }, { "kind": "derived_rebuilding" }] }
```

| Reason | Meaning |
|---|---|
| `database_unreachable` | `select 1` failed on the read server (the one at `DATABASE_READ_URL`), or the whole read server check took more than 2 seconds. |
| `derived_unreadable` | The read server responds, but its `derived` schema is missing, is empty, or has tables that this image's queries can't read. [Operations](operations.md#fix-unreadable-derived-tables) lists the causes. |
| `night_workers_not_ready` | The night workers' warm-up task is still running or has failed. |
| `notes_migrating` | The notes migrations are still running. |
| `migration_failed` | A migration run failed, and the migrator retries it in 2 minutes. |
| `unknown_migration` | The database has a migration from a newer image, so this image is a rollback. |
| `derived_rebuilding` | Ingest is deciding whether to rebuild, or a rebuild is running and queries can't read the old tables. |
| `derived_blocked` | Ingest's startup loop is blocked. The `reason` field contains the loop's error, such as `nights_dropped`. |

The read server check, `NightWorkers`, the notes migrator, and ingest each report their own reasons from a `notReady()` method. `ReadinessCheck` calls them in that order and concatenates their lists.

The read server is the one at `DATABASE_READ_URL`, where the `api` pool's queries run. `/readyz` checks it on each request, so Kubernetes stops sending traffic to a pod that loses its database. When the URL's host resolves to several servers, each request checks only one of them.

The check runs `select 1` and then reads `derived.meta`. It needs the second read because ingest checks only the primary, and a standby can receive the tables later. The check passes when the tables are at the image's `derived_version`, or when they're from another version with the same schema ([Ingest](ingest.md#startup)). While ingest reports `derived_rebuilding` or `derived_blocked`, the check skips `derived.meta`, because that reason already explains why queries can't read `derived`.

A pod whose queries run on a standby stays ready while the primary fails over. Until the failover ends, every request that uses the `write` pool returns `unavailable`. That includes explorer runs, because each one saves a short link. Both `/healthz` and `/readyz` skip authentication and tracing.

## Ingest flow

```mermaid
flowchart TD
  folder[("CPAP data folder")]
  start["Ingest reads derived.meta"]
  rebuild["rebuild imports all nights"]
  poll["poll imports new and changed files"]
  workers["night workers compute each night"]
  next[("derived_next")]
  tables[("derived")]
  start -- "missing, empty, or another version" --> rebuild
  start -- "this image's version" --> poll
  rebuild -- "when it finishes" --> poll
  poll -- "derived.meta is empty" --> rebuild
  poll -- "derived.meta has another version" --> skip["skip the import"]
  folder --> rebuild & poll
  rebuild & poll --> workers
  workers -- "during a rebuild" --> next
  workers -- "during a poll" --> tables
  next -- "swap" --> tables
```

A rebuild loads every night into `derived_next`, then swaps `derived_next` in for `derived`. A poll imports only new and changed files straight into `derived`. Both write through the `write` pool. [Ingest](ingest.md) covers each step.

## Requests

```mermaid
sequenceDiagram
  participant C as client
  participant A as requireAuthor
  participant R as tRPC, MCP, or the recordings routes
  participant S as channel services
  participant P as pool
  C->>A: request to /trpc, /recordings, or /mcp
  A-->>C: 403 when the identity check fails, 503 when the identity provider is unreachable
  A->>R: the author and the channel
  R->>S: call the channel's services
  S->>P: query or write
  P-->>S: rows
  S-->>R: Result
  R-->>C: response
```

`requireAuthor` sets the channel: web for `/trpc` and `/recordings`, MCP for `/mcp` ([Auth](auth.md)). The web channel's queries run on the `api` pool, and the MCP channel's queries run on the `agent` pool, so agents can't use up the web app's connections. Writes from either channel go through the `write` pool.

## Database pools

`DbModule` creates three pools and stores them in a private field. Its `write` field has the write pool (`write.pool`) and a Drizzle database on that pool (`write.db`). Its `runner(pool)` method returns the [`QueryRunner`](query.md#running-sql) for `pool`, which is `api` or `agent`.

The `write` pool connects to `DATABASE_URL`. The `api` and `agent` pools connect to `DATABASE_READ_URL`, which defaults to `DATABASE_URL`. airway reads notes, findings, short links, and query history through the `write` pool, so a reader sees a change as soon as it's saved. The pools have these settings:

| Pool | Size | `statement_timeout` | `search_path` | Used for |
|---|---|---|---|---|
| `write` | 10 | none | Postgres's default | every write, through Drizzle (`db.write.db`) or pg (`db.write.pool`) |
| `api` | 20 | 10 s | `derived` | the web API's queries |
| `agent` | 10 | 15 s | `derived` | agents' queries over MCP |

Each pool's connections appear in `pg_stat_activity` as `airway-<pool>`. The `api` and `agent` pools set `search_path`, so SQL from the explorer or an agent can name a table such as `nights` without its schema. They also set `client_connection_check_interval`, so Postgres ends a running statement soon after airway [closes the connection](query.md#cancellation).

The pools are small enough that two servers can overlap during a deploy without exceeding Postgres's default `max_connections` of 100. A pool closes a connection that has been idle for 10 minutes. It also sends TCP keepalive probes, so when the database's host dies, it drops its idle connections within about 20 seconds.

Pools connect on their first query, so a server with no database still starts and answers `/healthz`. When an idle connection drops, the pool logs the error and opens a replacement on the next query. When a checked-out connection drops, the statement that was running fails, and its caller handles the error. Shutdown closes the pools after the listener stops.

A connection attempt to an unreachable database host times out after 5 seconds and releases its pool slot. A call that waits 5 seconds for a connection also fails. When a pool can't provide a connection, `pool.connect`, `pool.query`, and Drizzle fail with `ConnectionFailed`, whose cause is pg's error. The message is `no free connection` when the call timed out while other callers held every connection in the pool, and `database connection failed` when airway couldn't connect.

`pools.ts` has one table that maps each Postgres type airway parses to its parser and its kind. Each pool parses these types, and `kindOf(oid)` returns a result column's kind:

| Postgres type | Parsed to | Kind |
|---|---|---|
| `int2`, `int4`, `int8`, `oid`, `float4`, `float8`, `numeric` | `number` | `number` |
| `bool` | `boolean` | `boolean` |
| `timestamptz` | `Temporal.Instant` | `timestamp` |
| `timestamp` | `Temporal.PlainDateTime` | `datetime` |
| `date` | `Temporal.PlainDate` | `date` |
| `time` | `Temporal.PlainTime` | `time` |

- The `int8` parser throws a `RangeError` for a value past 2^53, such as a corrupt counter, because `number` would round the value.
- `numeric` is what `avg()` and `sum()` of an integer column return. `number` rounds a `numeric` of more than 15 digits.
- A Temporal parser throws a `RangeError` for a value that its type can't hold, such as `infinity`.

A pool leaves every other type to pg's parser, which returns `jsonb` as an object and a Postgres array as a JavaScript array. [`QueryRunner.run`](query.md#running-sql) parses with `cellTypes`, which uses the same table and returns a value of any other type as the text that Postgres prints. `kindOf` reports that type as `text`.

Each pool sets its own parsers and leaves pg's global `types` unchanged, so other pg clients in the process, such as the test database fixture, keep pg's defaults.

## Routes

`createApp(core, { web, mcp }, { webRoot, readiness })` in `src/http/app.ts` builds the app from `CoreModule`, a `WebChannel`, and an `McpChannel`:

- `createApp` sets the Content-Security-Policy header from `@airway/contract/csp` on every response that doesn't already have one, including 404s and errors. The handler that serves `index.html` sets its own policy with a fresh style nonce ([Content-Security-Policy](web.md#content-security-policy)).
- `GET /healthz` answers `{"status":"ok"}`.
- `GET /readyz` returns the result of `readiness()` as JSON, with status 200 or 503 ([Readiness](#readiness)).
- `/assets/*` serves the web build's hashed files and returns 404 for a file that's missing.
- `GET` for a root-level `.png`, `.svg`, or `.webmanifest` file, such as `/icon-192.png`, serves the file from the web app's `public/` folder and returns 404 for a file that's missing ([Home screen](web.md#home-screen)).
- Any other `GET` returns `index.html` with a fresh nonce in place of the placeholder. A deep link such as `/explore?q=…` loads the web app, which reads the URL.
- The `onError` handler logs an unhandled error and returns a plain-text response without the error's details. The status is 503 if `errorKind(error)` returns `unavailable`, or 500 for any other error.

Each module that serves HTTP exports `routes(…): Hono` from its own folder. `routes(…)` takes the services and other values that the module's routes use. `createApp` mounts each module's routes with `app.route(path, routes(…))` before it adds the deep-link fallback. MCP's `routes(logger, services)` in `src/mcp/routes.ts` takes the root logger and the MCP channel's services, and `createApp` mounts it at `/mcp` ([MCP](mcp.md)). The waveform module's `routes(services)` in `src/waveform/routes.ts` takes the web channel's services, and `createApp` mounts it at `/recordings` ([Waveforms](waveforms.md#recording-files)). A module's middleware stays inside its own sub-app. The one exception is `requireAuthor`. `createApp` itself mounts `requireAuthor` on `/trpc/*`, `/recordings/*`, and `/mcp`, so every route under those paths runs it ([Auth](auth.md)).

## tRPC

The web app calls the server through tRPC, which `createApp` mounts at `/trpc` behind `requireAuthor` ([Auth](auth.md)). `src/trpc/router.ts` defines `appRouter`, and the web app imports its type, `AppRouter`, from `@airway/server/trpc` to get a typed client. `AppRouter` is only a type, so TypeScript erases the import when it compiles the web app.

tRPC serializes values with `transformer` from `@airway/contract/transformer`, which is superjson with the contract's `Temporal` types registered. A procedure can return a `Temporal` value, such as a `Temporal.Instant` or a `Temporal.Duration`, and the client receives the same type. The client may send a query as a POST, because explorer queries can be too long for a URL.

The `zstd` middleware in `src/http/zstd.ts` compresses tRPC responses and a night's recording files with zstd from `node:zlib`. When the request's `Accept-Encoding` lists zstd, it compresses a JSON or `multipart/form-data` response of 1 KB or more and sets `Content-Encoding: zstd` on the compressed response. It leaves every other response uncompressed. It adds `Vary: Accept-Encoding` to every JSON or `multipart/form-data` response, so a cache stores the compressed and the uncompressed response separately. For a request that accepts zstd, the request's span records the body's size as `http.response.body.size` and its size before compression as `airway.http.response.uncompressed_size`. `createApp` mounts the middleware only on `/trpc/*` and `/recordings/*`, so `/mcp` responses stay uncompressed.

Every procedure builds on `procedure` from `src/trpc/init.ts`. Its `ctx` has:

- `services`: the web channel's query, run, summary, link, history, notes, findings, waveform, and status services
- `author`: the caller, which `requireAuthor` identifies
- `signal`: a signal that aborts when the client disconnects
- `log`: a child logger bound to `module: "trpc"` and the procedure's path

A procedure is a controller: it parses input, calls a service, and maps the result. A service doesn't depend on tRPC, so the procedure maps the service's outcomes. A method that can refuse a call or find nothing returns a union of outcomes, and each outcome has a `kind`. When the method succeeds, the procedure returns the data. For any other outcome, it throws a `TRPCError`:

```ts
export const linksRouter = router({
  resolve: procedure.input(LinkCode).query(async ({ ctx, input }) => {
    const target = await ctx.services.links.resolve(input.code);
    if (target.kind === "not_found") {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return target;
  }),
});
```

The run, findings, and waveform services return a `Result` instead, and each has its own error union. `toTRPC(result, codeFor)` in `src/trpc/errors.ts` returns the `Ok` value, or throws a `TRPCError` with the code that `codeFor` returns for the error. Each service has one `codeFor` that covers its whole union, so the build fails on a new error case until `codeFor` maps that case.

If the error has a `message`, `toTRPC` copies it into the `TRPCError`, and tRPC sends it to the client. For a SQL error, the message is the one that Postgres returned. For an error that has no `message`, the client receives only the code. The service has already logged the failure ([Observability](observability.md#errors)).

When a procedure throws an error that isn't a `TRPCError`, a middleware in `src/trpc/init.ts` logs the error with the message "procedure failed". It responds with `SERVICE_UNAVAILABLE` if `errorKind(error)` returns `unavailable`, or with `INTERNAL_SERVER_ERROR` for any other error. The client receives only the code.

The query, SQL, summary, link, and status procedures map their services' outcomes to these codes:

| Outcome | Code |
|---|---|
| `sql_error` from `sql.run`, whose SQL the caller wrote | `BAD_REQUEST` |
| `sql_error` from a builder query, whose SQL the server compiled | `INTERNAL_SERVER_ERROR` |
| `timeout` | `TIMEOUT` |
| `cancelled` | `CLIENT_CLOSED_REQUEST` |
| an unknown short code | `NOT_FOUND` |

The notes procedures map the notes service's outcomes ([Notes](notes.md#checks)):

| Outcome | Code |
|---|---|
| `invalid`, with the service's message | `BAD_REQUEST` |
| `not_found` | `NOT_FOUND` |

The findings procedures map the findings service's errors ([Notes](notes.md#findings)). Query errors map as in the first table, with `INTERNAL_SERVER_ERROR` for `sql_error`:

| Error | Code |
|---|---|
| `invalid`, with the service's message | `BAD_REQUEST` |
| `not_found` | `NOT_FOUND` |
| `unavailable` | `SERVICE_UNAVAILABLE` |

`waveform.night` maps the waveform service's `not_found` to `NOT_FOUND` ([Waveforms](waveforms.md#night-overview)). Query errors map as in the first table, with `INTERNAL_SERVER_ERROR` for `sql_error`.

If a spec fails `querySpec`, the procedure responds with `BAD_REQUEST` before it calls a service. The message includes the field's name and, for an unknown column, the dataset's columns.

Each call runs in a span named `trpc.<path>` and records its duration on the `rpc.server.call.duration` histogram. The server sets `rpc.method` to the procedure's path on both the span and the histogram point. When a call fails, the span records the tRPC code as `error.type`. Only a code that maps to a 5xx marks the span as an error. The server keeps procedure inputs out of the span and the histogram.

### Procedures

The contract defines the inputs and return types of the procedures in this table. The router serves `ping`, `app.status`, and the query, SQL, link, history, notes, findings, and summary procedures. The input schemas and return types are in these `@airway/contract` modules:

- Queries: `api/procedures` and `query/spec`
- Notes: `notes/inputs` and `api/procedures`
- Trends: `api/summary`
- Waveforms: `api/waveform`
- App: `api/status`

A zod schema validates each procedure's input. The server sends each output without validating it. The server's types guarantee each output, and rows from Postgres are parsed where they're read. A run that records history is a mutation, because it writes.

| Procedure | Kind | Input | Returns |
|---|---|---|---|
| `query.run` | mutation | `querySpec` | `QueryResult & RunLinks` |
| `query.tile` | query | `querySpec` | `QueryResult` |
| `query.rows` | query | `BucketSelection` | `BucketRows` |
| `sql.run` | mutation | `SqlStatement` | `SqlResult & { shortLink: string }` |
| `links.resolve` | query | `LinkCode` | `ShortLinkTarget` |
| `history.list` | query | `ListHistory` | `HistoryPage` |
| `notes.list` | query | `ListNotes` | `Note[]` |
| `notes.get` | query | `NoteId` | `Note` |
| `notes.add` | mutation | `AddNote` | `Note` |
| `notes.update` | mutation | `UpdateNote` | `Note` |
| `notes.delete` | mutation | `NoteId` | `Note` |
| `notes.restore` | mutation | `NoteId` | `Note` |
| `findings.get` | query | `NoteId` | `Finding` |
| `findings.runNow` | mutation | `NoteId` | `Snapshot` |
| `summary.lastNight` | query | none | `LastNightSummary` |
| `summary.range` | query | `SummaryRange` | `RangeSummary` |
| `summary.settingsChanges` | query | `NightRange` | `SettingChange[]` |
| `waveform.night` | query | `WaveformNight` | `WaveformOverview` |
| `app.status` | query | none | `AppStatus` |

MCP's `save_finding` calls the findings service directly, so the table lists only `findings.get` and `findings.runNow`.

### app.status

`app.status` returns the values that the web app's header shows. `StatusService` in `src/status.ts` reads the imported data, and `toAppStatus` combines that data with the config and today's date. Each field comes from one of these sources:

| Field | Source |
|---|---|
| `displayName`, `timeZone` | The config |
| `age`, `ruleSet` | The config's birth date and today's date in the home time zone |
| `deviceModel`, `nights`, `derivedVersion` | One statement, which `ImportedDataService` runs |

`age` holds whole years and months. It replaces the birth date, because a name and a birth date together identify a minor. Before the first import, `deviceModel`, `nights`, and `derivedVersion` are null.

The MCP instructions state the same name, age, rule set, and device model ([MCP](mcp.md#instructions)). When airway can't read the imported data, `app.status` returns an error. The instructions tell the agent that the read failed. If the read threw an error, `StatusService.readForAgent` logs it. A missing table (`42P01`) or a missing schema (`3F000`) means that nothing has been imported yet, and any other Postgres error is a failed read.

## The web build

`pnpm build` builds the web app into `packages/server/dist/public/`, next to the server bundle, where `main.ts` looks for it. With no build there, as in `pnpm dev`, the server serves only the API, and Vite serves the web app.

## Dependencies in the bundle

Packages listed under `dependencies` in `packages/server/package.json` stay external, and Node loads them from `node_modules`. Rolldown bundles workspace packages, such as `@airway/contract`. When a workspace package depends on a package that must stay external, list that package there too, as simdkit is for `@airway/edf`. Otherwise rolldown copies it into the bundle.
