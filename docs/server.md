# Server

The server in `packages/server` is one Node process, a Hono app that serves the API and the built web app. `src/main.ts` is the entry point, and Rolldown bundles it to `dist/main.js`. Rolldown bundles the telemetry preload, `src/instrument.ts`, on its own to `dist/instrument.js`, and `node --import` runs the preload first ([Observability](observability.md#telemetry-startup)). The night worker is a third bundle, `dist/night-worker.js`, because each worker thread loads its own file.

## Startup and shutdown

`main.js` starts the server. `main.js rebuild` runs the [rebuild command](operations.md#rebuild-by-hand) instead, with only the modules that a rebuild needs. Any other argument prints the usage and exits with code 2.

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
  S-->>R: outcome
  R-->>C: response
```

`requireAuthor` sets the channel: web for `/trpc` and `/recordings`, MCP for `/mcp` ([Auth](auth.md)). The web channel's queries run on the `api` pool, and the MCP channel's queries run on the `agent` pool, so agents can't use up the web app's connections. Writes from either channel go through the `write` pool.

## Database pools

airway has three Postgres pools, so agents can't use up the web app's connections:

| Pool | Size | `statement_timeout` | Used for |
|---|---|---|---|
| `write` | 10 | none | every write, and reads of notes, findings, short links, and query history |
| `api` | 20 | 10 s | the web API's queries |
| `agent` | 10 | 15 s | agents' queries over MCP |

The `write` pool connects to `DATABASE_URL`. The `api` and `agent` pools connect to `DATABASE_READ_URL`, which defaults to `DATABASE_URL`. airway reads notes through the `write` pool, so a reader sees a change as soon as it's saved, even when the other pools read from a standby.

The `api` and `agent` pools set `search_path` to `derived`, so SQL from the explorer or an agent can name a table such as `nights` without its schema. They also make Postgres end a running statement soon after airway [closes the connection](query.md#cancellation).

The pools are small enough that two servers can overlap during a deploy without exceeding Postgres's default `max_connections` of 100. Each pool's connections appear in `pg_stat_activity` as `airway-<pool>`.

A pool connects on its first query, so a server with no database still starts and answers `/healthz`. When an idle connection drops, the pool logs a warning and opens a replacement on the next query. When the database's host dies, TCP keepalive probes drop the idle connections within about 20 seconds.

A call that can't get a connection within 5 seconds fails with `ConnectionFailed`. Its message tells the two causes apart:

- `no free connection`: other callers held every connection in the pool.
- `database connection failed`: airway couldn't connect.

## Routes

`createApp` builds the HTTP app. A module that serves HTTP exports `routes(…): Hono` from its own folder, and `routes(…)` takes the services that its routes use. Mount it in `createApp`, before the fallback that returns the web app's page for every other `GET`.

A module's middleware stays inside its own sub-app. `requireAuthor` is the exception: `createApp` mounts it on every path that needs an author, so it also runs for a new route under one of those paths ([Auth](auth.md)).

When a route throws, the app logs the error and responds in plain text without the error's details. The status is 503 when the database is unavailable, and 500 for any other error.

## tRPC

The web app calls the server through tRPC at `/trpc`. It imports the router's type, `AppRouter`, from `@airway/server/trpc` to get a typed client. TypeScript erases that import, so no server code reaches the web bundle.

Both ends use the contract's `transformer`, so a `Temporal` value is still a `Temporal` value when it arrives. The client may send a query as a POST, because explorer queries can be too long for a URL.

A procedure is a controller: it parses the input, calls a service, and maps the result. A service doesn't depend on tRPC. A service method that can reject a call, or whose record can be missing, returns a union of outcomes, each with a `kind`. The procedure returns the data for a success and throws a `TRPCError` for any other outcome:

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

- **SQL errors.** SQL that the caller wrote fails with `BAD_REQUEST`. SQL that airway compiled fails with `INTERNAL_SERVER_ERROR`. The client gets Postgres's message in both cases.
- **Unexpected errors.** When a procedure throws any other error, the server logs it and the client gets only a code. The code is `SERVICE_UNAVAILABLE` when the database is unavailable.
- **Mutations.** A run that records history is a mutation, because it writes.
- **Outputs.** A zod schema checks each input. The server doesn't check outputs, because its types guarantee them and rows from Postgres are parsed where they're read.

Each call has a span and a duration metric ([Observability](observability.md#metrics)). Neither records the input, because inputs contain queries and note text.

## The web build

`pnpm build` builds the web app into `packages/server/dist/public/`, next to the server bundle, where `main.ts` looks for it. With no build there, as in `pnpm dev`, the server serves only the API, and Vite serves the web app.

## Dependencies in the bundle

Packages listed under `dependencies` in `packages/server/package.json` stay external, and Node loads them from `node_modules`. Rolldown bundles workspace packages, such as `@airway/contract`. When a workspace package depends on a package that must stay external, list that package there too, as simdkit is for `@airway/edf`. Otherwise rolldown copies it into the bundle.
