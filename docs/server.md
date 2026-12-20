# Server

The server in `packages/server` is one Node process, a Hono app that serves the API and the built web app. `src/main.ts` is the entry point, and Rolldown bundles it to `dist/main.js`. Rolldown bundles the telemetry preload, `src/instrument.ts`, on its own to `dist/instrument.js`, and `node --import` runs the preload first ([Observability](observability.md#telemetry-startup)).

## Startup and shutdown

`main.ts` passes the command-line arguments to `parseCommand` from `src/runtime/command.ts` before it loads the config:

- With no argument, it starts the server, as below.
- `rebuild` runs the rebuild command with the remaining arguments and exits with its code ([Ingest](ingest.md#rebuild-command)). It builds `CoreModule`, `DbModule`, `NightPool`, and `IngestModule`, as the server does, but starts only the night pool.
- With any other argument, `main.ts` writes the usage line `main.js [rebuild [--allow-dropped-nights]]` to stderr and exits with code 2.

```mermaid
sequenceDiagram
  participant Main as main.ts
  participant Server
  participant HTTP as HTTP listener
  Main->>Main: loadConfig(), or exit 1
  Main->>Server: new Server(config, paths): modules, HTTP app
  Main->>Server: start()
  Server->>Server: start the night pool, run the warm-up task
  Server->>HTTP: listen on PORT
  Note over HTTP: /healthz returns 200, /readyz returns 503
  par
    Server->>Server: NotesMigrator: migrate, retry every 2 minutes on failure
  and
    Server->>Server: Ingest: rebuild if needed, then poll
  end
  Note over HTTP: /readyz returns 200 once every check passes
  Main->>Server: SIGTERM or SIGINT: dispose
  Server->>Server: stop ingest, then the migration retries
  Server->>HTTP: close
  Server->>Server: close the night pool, then the database pools
```

The `Server` constructor only builds `CoreModule`, `DbModule`, the night pool, `IngestModule`, and the HTTP app. `start()` starts the night pool, the listener, the notes migrations, and ingest, in that order. Disposing the server stops them in the reverse order and then closes the database pools.

The notes migrations in `dist/migrations/` ([Notes](notes.md#migrations)) and ingest ([Ingest](ingest.md#startup)) run at the same time, because `derived` doesn't depend on `notes`. Both acquire airway's advisory lock, so only one of them runs its locked steps at a time. Ingest reads `derived.meta` without the lock, so it can decide that `derived` is current while a migration waits for the lock. The migrator retries a failed run after 2 minutes. After `unknown_migration`, the migrator stops retrying and logs an error, because a person has to deploy the newer image again.

Disposing the server waits for a migration, poll, or rebuild in flight. A rebuild can outlast Kubernetes' termination grace period, and Kubernetes then ends it with SIGKILL. Killing a rebuild is safe, because the rebuild swaps in its tables only at its last step. The next pod starts the rebuild over.

### Readiness

`GET /readyz` returns 200 `{"status":"ready"}` once every check passes, and 503 otherwise. A 503's body lists each check that hasn't passed:

```json
{ "status": "not_ready", "reasons": [{ "kind": "notes_migrating" }, { "kind": "derived_rebuilding" }] }
```

| Reason | Meaning |
|---|---|
| `database_unreachable` | `select 1` on the `api` pool failed or took more than 2 seconds. |
| `night_pool_not_ready` | The night pool's warm-up task is still running or has failed. |
| `notes_migrating` | The notes migrations are still running. |
| `migration_failed` | A migration run failed, and the migrator retries it in 2 minutes. |
| `unknown_migration` | The database has a migration from a newer image, so this image is a rollback. |
| `derived_rebuilding` | Ingest is deciding whether to rebuild, or a rebuild is running and queries can't read the old tables. |
| `derived_blocked` | Ingest's startup loop is blocked. The `reason` field contains the loop's error, such as `nights_dropped`. |

`readinessReasons(inputs)` computes the list. `/readyz` runs the database check on each request, so Kubernetes stops sending traffic to a pod that loses its database. Both endpoints skip authentication and tracing.

## Shared dependencies

`src/runtime/context.ts` defines `AppContext`: the config, the root logger, a clock, the database pools, and the night pool ([Ingest](ingest.md#night-pool)). `CoreModule` receives the config, creates the root logger, and provides the clock. `DbModule` creates the database pools and the notes migrator. `IngestModule` builds the importer, the rebuilder, the rebuild command, and the `Ingest` loop from `CoreModule`, the write pool, and the night pool.

`NotesModule` builds the notes service, `LinksModule` builds the link store, and `HistoryModule` builds the history store. All three write through the write pool. `ChannelModule` in `src/runtime/channel.ts` builds the services that run one channel's queries, on the `api` pool for the web channel and on the `agent` pool for the MCP channel. `Server` builds an `AppContext` from `CoreModule`, `DbModule`, and the night pool, and one `ChannelModule` per channel. It passes the context and each channel's services to `createApp`. A function that takes the context logs through `ctx.logger.child({ module })`. Classes receive each dependency as a constructor argument.

Tests build a context with `testContext()` from `tests/support/context.ts`. That context has synthetic config, a silent logger, a fixed clock, database pools that connect only when a test queries them, and a stub night pool whose `run` returns `worker_failed` for every night. `testApp(ctx, options)` builds the HTTP app with the services that `testServices(ctx)` builds for each channel, as `Server` does.

## Database pools

`createPools(config, logger)` in `src/db/pools.ts` creates three pools that connect to `DATABASE_URL`. `DbModule` calls it, and `Server` and `runRebuild` put the pools on `ctx.db`:

| Pool | Size | `statement_timeout` | `search_path` | Used for |
|---|---|---|---|---|
| `write` | 7 | none | Postgres's default | every write, through Drizzle (`ctx.db.write.db`), and [cancelling a query](query.md#cancellation) on the other two pools |
| `api` | 5 | 10 s | `derived` | the web API's queries |
| `agent` | 3 | 15 s | `derived` | agents' queries over MCP |

Each pool's connections appear in `pg_stat_activity` as `airway-<pool>`. The `api` and `agent` pools set `search_path`, so SQL from the explorer or an agent can name a table such as `nights` without its schema.

Pools connect on their first query, so a server with no database still starts and answers `/healthz`. A connection attempt to an unreachable database host times out after 5 seconds and releases its pool slot. Shutdown closes the pools after the listener stops. When an idle connection drops, the pool logs the error and opens a replacement on the next query. When a checked-out connection drops, the statement that was running fails, and its caller handles the error.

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

A pool leaves every other type to pg's parser, so `jsonb` arrives as an object and an array as a JavaScript array. [`runStatements`](query.md#running-sql) parses with `cellTypes`, which uses the same table and returns a value of any other type as the text that Postgres prints. `kindOf` reports that type as `text`.

Each pool sets its own parsers and leaves pg's global `types` unchanged, so other pg clients in the process, such as the test database fixture, keep pg's defaults.

## Routes

`createApp(ctx, services, { webRoot, readiness })` in `src/http/app.ts` builds the app from the context and each channel's services:

- `createApp` sets the Content-Security-Policy header from `@airway/contract/csp` on every response that doesn't already have one, including 404s and errors. The handler that serves `index.html` sets its own policy with a fresh style nonce ([Content-Security-Policy](web.md#content-security-policy)).
- `GET /healthz` answers `{"status":"ok"}`.
- `GET /readyz` returns the result of `readiness()` as JSON, with status 200 or 503 ([Readiness](#readiness)).
- `/assets/*` serves the web build's hashed files and returns 404 for a file that's missing.
- `GET` for a root-level `.png`, `.svg`, or `.webmanifest` file, such as `/icon-192.png`, serves the file from the web app's `public/` folder and returns 404 for a file that's missing ([Home screen](web.md#home-screen)).
- Any other `GET` returns `index.html` with a fresh nonce in place of the placeholder. A deep link such as `/explore?q=…` loads the web app, which reads the URL.
- The `onError` handler logs an unhandled error and returns a plain-text 500 response without the error's details.

Each module that serves HTTP exports `routes(ctx): Hono` from its own folder. `createApp` mounts each module's routes with `app.route(path, routes(ctx))` before it adds the deep-link fallback. MCP's `routes(ctx, services)` in `src/mcp/routes.ts` also takes each channel's services, and `createApp` mounts it at `/mcp` ([MCP](mcp.md)). The waveform module's `routes(services)` in `src/waveform/routes.ts` takes only the services, and `createApp` mounts it at `/recordings` ([Waveforms](waveforms.md#recording-files)). A module's middleware stays inside its own sub-app. The one exception is `requireAuthor`. `createApp` itself mounts `requireAuthor` on `/trpc/*`, `/recordings/*`, and `/mcp`, so every route under those paths runs it ([Auth](auth.md)).

## tRPC

The web app calls the server through tRPC, which `createApp` mounts at `/trpc` behind `requireAuthor` ([Auth](auth.md)). `src/trpc/router.ts` defines `appRouter`, and the web app imports its type, `AppRouter`, from `@airway/server/trpc` to get a typed client. `AppRouter` is only a type, so TypeScript erases the import when it compiles the web app.

tRPC serializes values with `transformer` from `@airway/contract/transformer`, which is superjson with the contract's `Temporal` types registered. A procedure can return a `Temporal` value, such as a `Temporal.Instant` or a `Temporal.Duration`, and the client receives the same type. The client may send a query as a POST, because explorer queries can be too long for a URL.

The `zstd` middleware in `src/http/zstd.ts` compresses tRPC responses and a night's recording files with zstd from `node:zlib`. When the request's `Accept-Encoding` lists zstd, it compresses a JSON or `multipart/form-data` response of 1 KB or more and sets `Content-Encoding: zstd` on the compressed response. It leaves every other response uncompressed. It adds `Vary: Accept-Encoding` to every JSON or `multipart/form-data` response, so a cache stores the compressed and the uncompressed response separately. For a request that accepts zstd, the request's span records the body's size as `http.response.body.size` and its size before compression as `airway.http.response.uncompressed_size`. `createApp` mounts the middleware only on `/trpc/*` and `/recordings/*`, so `/mcp` responses stay uncompressed.

Every procedure builds on `procedure` from `src/trpc/init.ts`. Its `ctx` has:

- `app`: the `AppContext`
- `services`: the query, run, summary, link, history, notes, findings, and imported-data services of the caller's channel
- `author`: the caller, which `requireAuthor` identifies
- `signal`: a signal that aborts when the client disconnects
- `log`: a child logger bound to `module: "trpc"` and the procedure's path

A procedure is a controller: it parses input, calls a service, and maps the result. A service returns a `Result` with its own error union and never imports tRPC. `toTRPC(result, codeFor)` in `src/trpc/errors.ts` returns the `Ok` value, or throws a `TRPCError` with the code that `codeFor` returns for the error. Each service has one `codeFor` that covers its whole union, so the build fails on a new error case until `codeFor` maps that case:

```ts
const code = (error: ResolveError): TRPC_ERROR_CODE_KEY => {
  switch (error.kind) {
    case "not_found":
      return "NOT_FOUND";
    case "unavailable":
      return "SERVICE_UNAVAILABLE";
    case "code_collision":
      return "INTERNAL_SERVER_ERROR";
  }
};

export const linksRouter = router({
  resolve: procedure
    .input(LinkCode)
    .query(({ ctx, input }) => toTRPC(ctx.services.links.resolve(input.code), code)),
});
```

If the service's error has a `message`, `toTRPC` copies it into the `TRPCError`, and tRPC sends it to the client. For a SQL error, the message is the one that Postgres returned. For an error that has no `message`, the client receives only the code. The service has already logged the failure ([Observability](observability.md#errors)).

The query, SQL, link, and history procedures map their services' errors to these codes:

| Error | Code |
|---|---|
| `sql_error` from `sql.run`, whose SQL the caller wrote | `BAD_REQUEST` |
| `sql_error` from a builder query, whose SQL the server compiled | `INTERNAL_SERVER_ERROR` |
| `timeout` | `TIMEOUT` |
| `cancelled` | `CLIENT_CLOSED_REQUEST` |
| `unavailable` | `SERVICE_UNAVAILABLE` |
| `code_collision` | `INTERNAL_SERVER_ERROR` |
| an unknown short code | `NOT_FOUND` |

The notes procedures map the notes service's errors ([Notes](notes.md#checks)):

| Error | Code |
|---|---|
| `invalid`, with the service's message | `BAD_REQUEST` |
| `not_found` | `NOT_FOUND` |
| `unavailable` | `SERVICE_UNAVAILABLE` |

The findings procedures map the findings service's errors ([Notes](notes.md#findings)). Query and short link errors map as in the table above, with `INTERNAL_SERVER_ERROR` for `sql_error`:

| Error | Code |
|---|---|
| `invalid`, with the service's message | `BAD_REQUEST` |
| `not_found` | `NOT_FOUND` |

`waveform.night` maps the waveform service's `not_found` to `NOT_FOUND` ([Waveforms](waveforms.md#night-overview)). Query errors map as in the first table, with `INTERNAL_SERVER_ERROR` for `sql_error`.

If a spec fails `querySpec`, the procedure responds with `BAD_REQUEST` before it calls a service. The message includes the field's name and, for an unknown column, the dataset's columns.

Each call runs in a span named `trpc.<path>` and records its duration on the `rpc.server.call.duration` histogram. The server sets `rpc.method` to the procedure's path on both the span and the histogram point. When a call fails, the span records the tRPC code as `error.type`. Only a code that maps to a 5xx marks the span as an error. The server keeps procedure inputs out of the span and the histogram.

### Procedures

The contract defines the inputs and return types of the procedures in this table. The router serves `ping`, `app.status`, and the query, SQL, link, history, notes, findings, and summary procedures. The input schemas and return types are in these `@airway/contract` modules:

- Queries: `api/procedures` and `query/spec`
- Notes: `notes/api`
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

`app.status` returns the values that the web app's header shows. `toAppStatus` in `src/status.ts` builds them from the config, today's date, and the imported data:

| Field | Source |
|---|---|
| `displayName`, `timeZone` | The config |
| `age`, `ruleSet` | The config's birth date and today's date in the home time zone |
| `deviceModel`, `nights`, `derivedVersion` | One statement, which `ImportedDataService` runs |

`age` holds whole years and months. It replaces the birth date, because a name and a birth date together identify a minor. Before the first import, `deviceModel`, `nights`, and `derivedVersion` are null.

`buildInstructions` also takes the name, age, rule set, and device model from `toAppStatus` ([MCP](mcp.md#instructions)).

## The web build

`pnpm build` builds the web app into `packages/server/dist/public/`, next to the server bundle, where `main.ts` looks for it. With no build there, as in `pnpm dev`, the server serves only the API, and Vite serves the web app.

## Dependencies in the bundle

Packages listed under `dependencies` in `packages/server/package.json` stay external, and Node loads them from `node_modules`. Rolldown bundles workspace packages, such as `@airway/contract`.
