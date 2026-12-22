# MCP

This page describes the MCP server and the tools that agents can call.

## Endpoint

The server speaks MCP over streamable HTTP at `/mcp`, built on `@modelcontextprotocol/server`. `createApp` mounts `requireAuthor` in front of it, so every call has an author on the `mcp` channel ([Auth](auth.md)).

`routes(logger, services)` in `src/mcp/routes.ts` builds a new MCP server for each request, so the endpoint is stateless. A client keeps working after the server restarts, without reconnecting. The route responds with 405 to a `GET` or `DELETE`, the requests a client uses to manage a session.

```mermaid
sequenceDiagram
  participant A as Agent
  participant R as /mcp route
  participant T as defineTool wrapper
  participant S as Service
  A->>R: POST tools/call run_sql
  R->>R: requireAuthor, then build a server for this author
  R->>T: validated arguments
  T->>S: runs.runSql(sql, author, signal)
  S-->>T: Result
  T-->>A: JSON text, or the error's message with isError
```

The server offers tools only.

## Instructions

A client reads the server's instructions when it connects. Only the responses to `initialize` and `server/discover` contain them, so airway builds them only for those two methods. For any other method, such as a tool call, airway skips the database read that the instructions need. `buildInstructions` writes the instructions from the values that `StatusService.readForAgent` returns ([Server](server.md#appstatus)):

- The first paragraph gives the patient's name, their age in whole years, and the device model. It says that the machine flags every event and scores the AHI, and that `nights.rule_set` stores the AASM rule set for the patient's age on each night. It also names the rule set that applies today. airway stores the rule set so that the agent can pick the right thresholds. The birth date stays in the config. Before the first import, the paragraph says that the device model isn't known yet. When airway can't read the imported data within 2 seconds, the paragraph says that the read failed and leaves out the device model. It also warns that tool calls may fail and tells the agent to retry a failed call later. The paragraph still gives the patient's name, age, and rule set, because they come from the config. A failed read doesn't stop the client from connecting.
- Seven fixed rules follow. They tell the agent to:
  - call `describe_datasets` first
  - lead with the numbers that the tools return, and label any number it calculates itself as an estimate
  - use display units with `run_query` and stored units with `run_sql`
  - use `summarize_nights` for a change over weeks or months
  - use `open_waveform` to link the person to the recorded breathing around an event
  - call `list_notes` before it explains a change in the numbers
  - give the person the result's `short_link` or `link`

The instructions stay under 1,500 characters, because every connected agent holds them in its context.

## Tools

`buildServer` in `src/mcp/server.ts` registers every tool in `TOOLS`. Each tool lives in its own file under `src/mcp/tools/` and is built with `defineTool(spec, handler)` from `src/mcp/tool.ts`:

- `spec` supplies the fields that `tools/list` returns: the name, title, description, a strict zod schema for the input, and `access`. The SDK checks a call's arguments against the input and rejects a call that doesn't match, before the handler runs.
- `handler(args, { services, author, signal })` calls a service and returns a `Promise` of either the text for the agent or a `ToolError`. `signal` aborts when the client cancels the call.

A tool that matches a tRPC procedure builds its input from the procedure's contract schema with `agentInput(schema, fields)` from `@airway/contract/api/agent`. Agents send JSON with snake_case names, and procedures take camelCase fields with Temporal values. `agentInput` publishes the schema's fields under snake_case names, renames the arguments to camelCase, and parses them with the contract schema. The handler receives the procedure's own input type, and the SDK rejects a call that breaks any of the contract's checks.

`fields` replaces each field that takes a Temporal value with `PlainDateString` or `InstantString`, which parse ISO strings and are in `@airway/contract/dates`. It also adds the descriptions that agents read. TypeScript rejects an `agentInput` call that leaves a Temporal field out of `fields`. `run_query` and `save_finding` build their own input; their sections explain why.

A tool is a controller, like a tRPC procedure: it calls the same services ([Server](server.md#trpc)) and maps the result. A `ToolError` has a `kind` and a `message`. The server returns the message as the call's result with `isError` set, so the agent can correct the call and try again.

| Kind | Meaning |
|---|---|
| `invalid_input` | The arguments broke a rule that the tool checks itself. `run_query` returns one line per problem, with the field's path and what's allowed there. |
| `not_found` | airway has no data for the range or item in the call. `summarize_nights` returns it for a range with no imported night, and the message includes the first and last imported night. |
| `query_error` | The statement failed, timed out, or was cancelled. For a failed statement, the message comes from Postgres. |
| `internal_error` | airway failed. The message tells the agent to try again later, and the log records the cause. |

`access` is `read` or `write`, and `defineTool` turns it into the hints that `tools/list` returns. A `read` tool is marked read-only and idempotent. A `write` tool sets `readOnlyHint`, `idempotentHint`, and `destructiveHint` to false, because it adds a record on every call and never removes one. `add_note` and `save_finding` are the `write` tools.

`defineTool` wraps each call. The call runs in a span named `tools/call <name>` and records its duration on the `mcp.server.operation.duration` histogram, both with `mcp.method.name` and `gen_ai.tool.name`. A failed call sets `error.type` to its kind. The wrapper logs one line per call with the tool, the outcome, and the duration. When the handler throws, the wrapper logs the error, sets `error.type` to the name that [`errorKind`](observability.md#traces) returns, and returns `internal_error`. The span, the histogram, and the log omit arguments and results, because those contain queries and data.

| Tool | Input | What it does |
|---|---|---|
| `describe_datasets` | none | Returns every dataset and column in the registry, with the nights that have data and `derived_version` |
| `run_query` | a builder query: `dataset`, `nights`, and optionally `calculations`, `filters`, `breakdowns`, `orders`, `havings`, `limit`, and `granularity` | Runs the query on the `agent` pool, records it in the history, and returns a table in display units with both links ([Running a query](query.md#running-a-query)) |
| `run_sql` | `sql`: one SELECT statement, up to 20,000 characters | Runs the statement read-only on the `agent` pool, records it in the history, and returns the rows in stored units ([Raw SQL](query.md#raw-sql)) |
| `summarize_nights` | `from`, `to`, `step`, and optionally `metrics` | Returns one row per night, week, or month with the figures of the trends page, in display units, and a link to that page ([Trends](trends.md)) |
| `open_waveform` | `night`, `from`, and `to` | Returns a link that opens the waveform viewer at a stretch of one night ([Waveforms](waveforms.md#links)) |
| `list_notes` | optionally `from`, `to`, and `category` | Returns the notes whose nights overlap the range, newest first ([Notes](notes.md#service)) |
| `add_note` | `first_night`, `category`, `body`, and optionally `last_night`, `date_precision`, `starts_at`, and `ends_at` | Stores a note whose author is the person the agent acts for, and returns the note's ID and a link ([Notes](notes.md#service)) |
| `save_finding` | `short_link` and `body` | Saves a builder query as a finding note with a snapshot of its rows, and returns the finding's ID, a link, its nights, and the row count ([Notes](notes.md#findings)) |

### describe_datasets

An agent calls `describe_datasets` before it queries. The result is JSON text built from the registry ([Data model](data-model.md)):

```json
{"derived_version":1,"nights":{"from":"2030-01-01","to":"2030-01-31"},"filter_operations":{"number":["=","!=",">"]},"datasets":[{"name":"events","description":"…","grain":"2s","columns":[{"name":"duration","kind":"number","role":"metric","stored_unit":"s","display_unit":"s","description":"…"}]}]}
```

- A metric has a `stored_unit`, which `run_sql` reads, and a `display_unit`, which the app shows. They differ for flow (L/s and L/min), volume (L and mL), and pressure (cmH2O and cmH₂O).
- An enum column lists its `values`.
- `filter_operations` lists the filter operations once for each kind of column, so the result stays under the 25,000-character cap.
- `nights` and `derived_version` come from `ImportedDataService`, which reads them in one statement on the `agent` pool. Both are null before the first import.

### run_query

`run_query` takes the fields of a query spec ([The query spec](query.md#the-query-spec)) without `v`. Its published input schema writes every column name as a plain string and is about 3,000 characters long. The full schema, `querySpec`, repeats each dataset's columns in every field and is about 20 times longer. Every connected agent would hold it in its context. `describe_datasets` gives the agent the names instead.

The handler checks the arguments with `parseSpec`. A wrong name returns `invalid_input` with the field's path and the dataset's valid names, so the agent can correct the call:

```
breakdowns[0]: Invalid option: expected one of "night"|"session"|"hour_of_night"|"type"|"source"|"outside_mask_on"
```

The handler then calls `RunService.runSpec` with the agent's author, the same call that tRPC's `query.run` makes. `toTable` in `src/query/agent-table.ts` flattens the result into one table:

- A query without a granularity returns one row per group, with the breakdowns and then the totals.
- A query with a granularity returns one row per group and time bucket, with the bucket's start, the group's breakdowns, and the bucket's values. The rows are ordered by group rank and then by time.
- A metric's column name ends with its display unit, such as `P95(leak) (L/min)`.

A builder query takes filter values and returns results in display units, because its link opens the same query in the explorer, where a person reads display units. `run_sql` reads the tables directly, so its values are in stored units.

The tool's description gives three worked examples, and a test parses each one with `parseSpec`:

```json
{"dataset":"events","nights":{"last":30},"breakdowns":["type"]}
```

### summarize_nights

`summarize_nights` calls `SummaryService.range`, the same call that tRPC's `summary.range` makes ([The summary service](trends.md#the-summary-service)). It exists because `run_query` can't combine nights the way the trends page does: `AVG` of `ahi` counts a two-hour night the same as a nine-hour one.

```mermaid
flowchart TD
  A[from, to, step, metrics] --> B{Range in order, at most 3,660 nights?}
  B -->|no| R[SDK rejects the call]
  B -->|yes| C{Sample percentile with step night?}
  C -->|yes| I
  C -->|no| D{Any night between the first and last imported night?}
  D -->|no| N[not_found]
  D -->|yes| E[SummaryService.range]
  E --> F[toSummaryTable, toolResult]
```

`metrics` accepts any metric column of `nights` and four sample percentiles: `leak_samples_p50`, `leak_samples_p95`, `mask_pressure_samples_p50`, and `mask_pressure_samples_p95`. The input schema lists every valid name, so the SDK rejects an unknown metric and its error message lists the valid names. Without `metrics`, the tool returns `usage`, `ahi`, `oai`, `cai`, `uai`, `hi`, `leak_p95`, and `mask_pressure_p95`. `oai`, `cai`, `uai`, and `hi` add up to `ahi`, within the rounding of each night's values.

A sample percentile covers every 2 s sample of a week or month, so a call that asks for a sample percentile with step `night` returns `invalid_input`. The message lists the machine's nightly percentiles, which answer the same question for one night.

A range that only partly overlaps the imported nights is summarized, and its buckets outside the imported nights have null values. Before the first import, the tool returns `not_found`.

`toSummaryTable` in `src/trends/summary-table.ts` flattens the buckets into one table. Each row has the bucket's `start`, then `nights`, `used_nights`, and `summarized_nights` ([How nights combine](trends.md#how-nights-combine)), then the metrics. A metric's column name ends with its display unit, such as `leak_p95 (L/min)`. The result's `link` opens the same range and step on the trends page.

A result has at most 200 rows and keeps the earliest buckets, so the description tells the agent to use `week` for a range over 200 nights and `month` for one over 1,400.

### open_waveform

`open_waveform` calls `WaveformService.open` and returns `{link}`. It reads the night's recorded time ranges on the `agent` pool and returns only the link. An agent that wants the numbers queries the `events`, `breaths`, or `samples` dataset.

`from` and `to` are ISO instants with an offset, so the agent can pass the timestamps of a query's rows. The input is `agentInput(WaveformRange, …)`, so the SDK rejects a stretch whose `from` isn't before `to`. The viewer's route runs the same check. The tool then checks the night's recordings before it returns a link, because the viewer draws an empty plot for a stretch without recordings:

| Case | Error |
|---|---|
| The night has no row in `derived.nights`, or has no recordings | `not_found` |
| No recording overlaps the stretch | `invalid_input`, with the times from the start of the night's first recording to the end of its last |

### list_notes

`list_notes` calls `NotesService.list`, the same call that tRPC's `notes.list` makes ([Notes](notes.md#service)). The instructions tell the agent to call it before it explains a change in the numbers, because a note often records the cause, such as a new mask or an illness.

`toNotesTable` in the tool's file turns the notes into one table, ordered by first night with the newest first:

| Column | Value |
|---|---|
| `id`, `first_night`, `last_night`, `date_precision`, `starts_at`, `ends_at`, `category` | The note's fields as stored |
| `author` | The author's label from `authorLabel`. A person's note shows their first name, and an agent's note shows "Agent for" and the first name of the person the agent worked for. |
| `body` | The Markdown text. A body over 2,000 characters is cut there and ends with an ellipsis. |
| `body_length` | The body's full length in characters |

The cut keeps one long note from filling the result. A body can have 32,000 characters and a result has at most 25,000 ([Caps](#caps)), so without the cut, one long note at the top of the list would leave the agent with an empty result. With the cut, a full result holds about 10 notes of plain text. Emoji and escaped characters such as newlines take more of the 25,000 characters, so notes full of them fit fewer to a result.

### add_note

`add_note` calls `NotesService.add`, the same call that tRPC's `notes.add` makes. The description tells the agent to call it only when the person asks to record something.

The input is `agentInput(AddNote, …)`. It takes ISO dates, and times with a UTC offset. The SDK rejects the `finding` category, an empty body, and a body over 32,000 characters before the handler runs. The service checks the rest ([Checks](notes.md#checks)). When the service refuses a note, the tool returns `invalid_input` with the service's message.

The description explains that nights follow the CPAP's clock, which stays on winter time all year, because a time range must fall inside the note's nights.

The note's author is the verified person on the `mcp` channel. airway labels the note "Agent for" plus the person's first name. An agent can't edit or delete a note. The person edits or deletes it in the web app.

The tool returns `{"id": 12, "link": "https://airway.example.test/notes/12"}`. `NotesService.link` builds the link from `AIRWAY_PUBLIC_URL`.

### save_finding

`save_finding` calls `FindingsService.save` ([Findings](notes.md#findings)). It's the only way to save a finding, because tRPC has no procedure for it. The description tells the agent to call it only when the person asks to save a finding.

The agent passes the `short_link` from `run_query`'s result. `agentInput` would name that field `short_code`, so the tool renames `short_link` itself and parses the result with `SaveFinding`. `ShortLink` takes the link's last path segment and checks it with `ShortCode`, the schema of a short link's code, so a bare code works too. The SDK rejects a value that doesn't end in a short code before the handler runs.

`save_finding` accepts only builder queries. airway runs a finding's query again after a scoring change, so the query needs fixed nights, and airway can't read the nights of a SQL statement. For a SQL short link, the tool returns `invalid_input` with a message that tells the agent to rebuild the query with `run_query` and save that link. An unknown short code returns `not_found`, and a failed run returns the error that `run_query` returns for it.

The result is one JSON object:

```json
{"id":12,"link":"https://airway.example/notes/12","first_night":"2030-01-01","last_night":"2030-01-31","row_count":4,"truncated":false}
```

`first_night` and `last_night` are the nights of the saved query. For a `{"last": n}` query, they're the dates that the range was fixed to. `row_count` is the number of rows in the first snapshot. `truncated` is true when those rows were cut at the limits of an agent result ([Caps](#caps)).

## Query results

A query tool returns one block of compact JSON text, defined by `agentResult` in `@airway/contract/api/agent`. `toolResult` in `src/mcp/result.ts` builds it, and writes each date or time as an ISO 8601 string:

```json
{"columns":["hour_of_night","COUNT"],"rows":[[2,14],[3,11]],"link":"…","short_link":"…","truncated":false}
```

Each row is an array instead of an object. The column names appear once, so the result has about 40% fewer characters.

`link` is the explorer link that opens the same query, and `short_link` is its `/s/<code>` form ([Links](explorer.md#links)). A SQL statement has only a `short_link`. A summary has only a `link`, which opens the trends page, because a summary isn't recorded in the history.

## Caps

A result has at most 200 rows and at most 25,000 characters. Every character takes up space in the agent's context, and an agent can't make good use of more than 200 rows.

`capForAgent(rows, budget)` applies both caps. It keeps the leading rows that fit and drops the rest, so every row in the result is complete. `budget` is the number of characters left from the 25,000 once the rest of the result is counted. `toolResult` measures the rest as the result's JSON with an empty `rows` array and the hint included.

A cut result has `truncated: true` and a `hint` that tells the agent to aggregate, filter, or narrow the night range. Only a cut result has a hint. A result is also cut when the service dropped rows before it called `toolResult`.
