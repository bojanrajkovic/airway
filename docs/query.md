# Query

How builder queries are written and compiled to SQL, and how SQL runs read-only.

## The query spec

A builder query is a JSON object called the spec. It names one dataset, the nights to read, and what to compute over their rows. The explorer's links, the builder, and the agent tools all use the same spec, so a person can open an agent's query in the explorer and change it.

This spec counts the obstructive apneas of the last 30 nights. It returns one count per night for each hour of the night:

```json
{
  "v": 2,
  "dataset": "events",
  "nights": { "last": 30 },
  "calculations": [{ "op": "COUNT" }],
  "where": { "column": "type", "op": "=", "value": "obstructive_apnea" },
  "breakdowns": ["hour_of_night"],
  "granularity": "night"
}
```

- `v`, `dataset`, and `nights` are required. `nights` is either the most recent n nights or a range of two dates.
- `calculations` are the numbers to compute. Without any, the query counts rows.
- `where` selects the rows to read ([Filter groups](#filter-groups)), and `havings` select the groups whose totals meet a condition.
- `breakdowns` are the columns to group by.
- `granularity` is the time step to bucket by, such as `5m` or `week`. Without one, the query returns only totals.
- `orders` and `limit` decide which groups come first and how many to return.

The fields and operations have Honeycomb's names, because agents already know how to write Honeycomb queries. An unknown field is an error, so airway never ignores a misspelled clause.

The schema is generated from the [registry](data-model.md#columns). A new column works in every clause that its kind allows, without a change to the schema. Numbers in filters and havings are in display units, so a leak filter is in L/min ([Units](data-model.md#units)).

### Filter groups

`where` is one filter, or a group that joins its members with `and` or `or`. A member can be a filter or another group. This condition selects the obstructive apneas that last at least 20 s or start between midnight and 4 a.m.:

```json
{
  "and": [
    { "column": "type", "op": "=", "value": "obstructive_apnea" },
    {
      "or": [
        { "column": "duration", "op": ">=", "value": 20 },
        { "column": "hour_of_night", "op": "<", "value": 4 }
      ]
    }
  ]
}
```

A query has at most 20 filters, counted across its groups. Groups can nest up to three levels deep, as in `A and (B or (C and D))`. The limit is three because a deeper condition is hard to read in the builder. When a group has the same word as the group that contains it, the two count as one level.

### Versions

`v` is the version of the spec's format. airway writes version 2. It also reads version 1, because links, the query history, and findings can contain version 1 specs. A version 1 spec has a flat list of `filters` and one `filter_combination` that joins all of them. `parseSpec` converts a version 1 spec to version 2 each time it reads the spec. The stored copy remains version 1.

### Range limits

Each time step has a longest range. airway rejects a fine step over a long range before it runs any SQL, because the result could have millions of buckets. With `auto`, airway picks the finest step that the dataset allows and that gives a group at most 300 buckets, which is about as many as a chart can show.

### Canonical form

Two different specs can describe the same query. For example, one can list a filter's values in another order or write out a default. airway rewrites every spec into one canonical form, so equivalent queries share a link and a cached result.

airway also removes brackets that don't change which rows match, so `A and (B and C)` becomes `A and B and C`.

Calculations, filters, breakdowns, orders, and havings keep the order they were written in, because the builder's rows and the charts follow it. A canonical spec is itself a valid spec.

### Generated specs

`@airway/contract/query/arbitrary` generates random valid specs from the registry. Use it to test any code that takes a spec. It covers a new column or operation without new test code.

## Compiling to SQL

airway compiles a spec to SQL without running it, so tests can check the statement on its own. Every value from the spec is a bound parameter. The SQL text comes only from the registry and the compiler, so nothing in a spec can add SQL to the statement.

`!=` and `not-in` also match rows whose column is empty, so each one returns exactly the rows that `=` or `in` leaves out. For example, the machine doesn't time hypopneas, and `duration != 10` on `events` still returns them.

## Running a query

```mermaid
flowchart TD
  S[parsed spec] --> N["find the first and last night"]
  N --> C["compile the groups, the totals, and the series"]
  C --> R["run the statements on one snapshot"]
  R --> U["convert to display units"]
  U --> Q[result]
```

A result has three parts:

- `groups` has one row per group, with each calculation over the whole night range.
- `series` has one row per group and time bucket.
- `totals` has each calculation over every row that the nights and filters match. It ignores the breakdowns, the havings, and the limit. The database computes it, because a P95 or a distinct count over all rows can't be combined from the groups.

The statements read the same snapshot, so an import that finishes during the query can't make them disagree. The same snapshot supplies the `derived_version` that a finding stores with its results ([Notes](notes.md#findings)).

The last n nights end at last night, which is yesterday's date in the home time zone.

The query's span records counts, such as the number of filters and groups. It never records the value of a filter or a having.

## Running SQL

`QueryRunner` runs builder queries, SQL that a person or an agent wrote, and the reads behind the trends page and the waveform viewer. Every run is read-only. Each `QueryRunner` uses one [pool](server.md#database-pools), `api` for the web app or `agent` for agents.

```mermaid
sequenceDiagram
  participant Caller
  participant Run as QueryRunner.run
  participant Conn as query pool connection
  Caller->>Run: statements, signal
  Run->>Conn: begin read only, repeatable read
  Run->>Conn: each statement
  Conn-->>Run: rows
  Run->>Conn: rollback, discard all
  Run->>Conn: release to the pool
  Run-->>Caller: rows
```

### The transaction

Every call runs inside `begin read only isolation level repeatable read`. Postgres rejects any statement that writes. Every statement of the call reads the same snapshot, so a rebuild that commits during the call can't change its results. The transaction always ends with `rollback`, then `discard all`:

- `rollback` undoes a session setting that a statement changed, such as `set_config('statement_timeout', '0', false)`. A commit would keep the setting for the connection's next caller.
- `discard all` releases session state that a rollback leaves in place, such as a session-level advisory lock. The pools set `search_path`, `statement_timeout`, and `client_connection_check_interval` when a connection starts, so `discard all` resets all three to the pool's values.

Each statement runs with the extended protocol, which rejects a text that contains two statements.

### Errors

`QueryRunner` returns an outcome for a statement that Postgres rejected, that timed out, or that the caller cancelled. It logs each one once:

| Outcome | Log level |
|---|---|
| `sql_error`, when the server has a problem such as a full disk or a missing permission | error |
| `sql_error`, when the SQL is broken, such as a syntax error or a missing table | error, or info when a person or an agent wrote the SQL or the table can be missing before the first import |
| `sql_error`, for anything else, such as a division by zero | info |
| `timeout` | warn |
| `cancelled` | info |

airway writes most statements itself, so broken SQL usually means a bug or a setup problem. `QueryRunner` therefore logs it at `error` by default.

A statement that runs out of memory or disk space is a `sql_error`, because one heavy query can cause it. The outcome includes Postgres's message, which an agent needs to fix the query.

When the database is unavailable, `QueryRunner` throws instead, and the error's kind is `unavailable`. That covers a failed or lost connection. It also covers a standby that cancels a query so that it can keep replaying changes from the primary. The code that catches the error logs it ([Observability](observability.md#errors)).

### Cancellation

To cancel a run, the caller aborts the `AbortSignal` that it passed to `QueryRunner.run`. `run` then returns `cancelled` at once and closes the connection that was running the statements. The `api` and `agent` pools set `client_connection_check_interval` to 1 second, so Postgres checks the connection every second while a statement runs. If airway has closed the connection, Postgres ends the statement. Without the setting, the statement would run until it finished or reached its timeout.

`QueryRunner.run` closes the connection instead of calling `pg_cancel_backend`, because `pg_cancel_backend` works only on the server that runs the statement. When a host name resolves to several servers, a second connection can reach a different server.

### Connection poolers

Connect airway to Postgres directly, because airway isn't tested with a connection pooler. PgBouncer conflicts with airway in two ways:

- **Settings.** The `api` and `agent` pools send `statement_timeout` and `client_connection_check_interval` when they connect. By default, PgBouncer rejects a connection that sends either setting. If you list both settings in PgBouncer's `ignore_startup_parameters`, PgBouncer accepts the connection but ignores the settings. In that case, set them in Postgres, for example on the role. Without `client_connection_check_interval`, Postgres keeps running a cancelled statement until it finishes or times out.
- **Transaction pooling.** Imports, rebuilds, and notes migrations hold a [session-level advisory lock](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS). With transaction pooling, PgBouncer can run each of airway's transactions on a different Postgres connection, so the lock can't reliably stop two imports or rebuilds from running at the same time. If `DATABASE_URL` points to PgBouncer, use session pooling.

### Raw SQL

The SQL view and the `run_sql` tool each run one statement. airway wraps the statement in a subquery to limit its rows, so only a statement that works inside `select * from (...)` runs. `EXPLAIN` and `SHOW` return Postgres's syntax error.

SQL reads the tables directly, so its results are in [stored units](data-model.md#units). Builder queries return display units. The web app gets up to 10,000 rows, and an agent gets up to 200 ([MCP](mcp.md#caps)).

A result column has a unit when the statement selects a [registry](data-model.md#columns) metric unchanged, such as `leak_p95` in `select night, leak_p95 from nights`. The column still has a unit when the statement uses an alias, a join, or a common table expression (CTE). airway omits the unit for a cast, an expression, an aggregate, or a `union`, because Postgres doesn't report a source column for those.

Postgres identifies the source table by its OID, an internal number that changes at every rebuild. airway therefore reads the names of the derived tables' columns in the same transaction as the statement, and doesn't cache them.

## Short links

Every query that a person or an agent runs gets a short link, `/s/<code>`. It opens the query in the explorer, and running the same query again reuses its link.

A builder query usually has a second link, which holds the whole spec in its URL. The short link is the only link for a SQL statement, and for a builder query whose URL would be too long.

A short link stops working when airway can no longer read its spec, for example after a column leaves the registry.

## History

Each run that a person or an agent starts adds one row to the query history. The row holds the short link's code, who ran the query and from where, the time, the row count, and whether the result was truncated.

```mermaid
flowchart TD
  A["runSpec or runSql"] --> L["LinkStore.shorten: the code"]
  L --> R["QueryService.run or SqlService.run, on the channel's pool"]
  R -->|ok| H["HistoryStore.record: one row"]
  H --> O["the result and its links"]
  R -->|error or cancelled| E["the error, and no history row"]
```

airway stores the short link before it runs the query, so a run that fails or is cancelled leaves a link but no history row. The next run of the same query reuses the link.
