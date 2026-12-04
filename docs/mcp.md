# MCP

This page describes the MCP server and the tools that agents can call.

## Endpoint

The server speaks MCP over streamable HTTP at `/mcp`, built on `@modelcontextprotocol/server`. `createApp` mounts `requireAuthor` in front of it, so every call has an author on the `mcp` channel ([Auth](auth.md)).

`routes(ctx, services)` in `src/mcp/routes.ts` builds a new MCP server for each request, so the endpoint is stateless. A client keeps working after the server restarts, without reconnecting. The route responds with 405 to a `GET` or `DELETE`, the requests a client uses to manage a session.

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

A client reads the server's instructions when it connects. `buildInstructions` in `src/mcp/instructions.ts` writes them for each request:

- The first line gives the patient's name, their age in whole years, the rule set that `ruleSetFor` picks for today, and the device model. The birth date stays in the config. Before the first import, the line says that the device model isn't known yet.
- Four fixed rules follow. They tell the agent to call `describe_datasets` first, to lead with the machine's numbers and label its own as estimates, to use display units with `run_query` and stored units with `run_sql`, and to give the person the result's link.

The instructions stay under 1,500 characters, because every connected agent holds them in its context.

## Tools

`buildServer` in `src/mcp/server.ts` registers every tool in `TOOLS`. Each tool lives in its own file under `src/mcp/tools/` and is built with `defineTool(spec, handler)` from `src/mcp/tool.ts`:

- `spec` supplies the fields that `tools/list` returns: the name, title, description, and a strict zod object for the input. The SDK checks a call's arguments against the input and rejects a call that doesn't match, before the handler runs.
- `handler(args, { services, author, signal })` calls a service and returns a `ResultAsync` with the text for the agent, or a `ToolError`. `signal` aborts when the client cancels the call.

A tool is a controller, like a tRPC procedure: it calls the same services ([Server](server.md#trpc)) and maps the result. A `ToolError` has a `kind` and a `message`. The server returns the message as the call's result with `isError` set, so the agent can correct the call and try again.

| Kind | Meaning |
|---|---|
| `invalid_input` | The arguments broke a rule that the tool checks itself. `run_query` returns one line per problem, with the field's path and what's allowed there. |
| `query_error` | The statement failed, timed out, or was cancelled. For a failed statement, the message comes from Postgres. |
| `internal_error` | airway failed. The message tells the agent to try again later, and the log records the cause. |

Every tool is marked read-only and idempotent.

`defineTool` wraps each call. The call runs in a span named `tools/call <name>` and records its duration on the `mcp.server.operation.duration` histogram, both with `mcp.method.name` and `gen_ai.tool.name`. A failed call sets `error.type` to its kind. The wrapper logs one line per call with the tool, the outcome, and the duration. A handler that throws is a bug, so the wrapper logs the exception and returns `internal_error`. The span, the histogram, and the log omit arguments and results, because those contain queries and data.

| Tool | Input | What it does |
|---|---|---|
| `describe_datasets` | none | Returns every dataset and column in the registry, with the nights that have data and `derived_version` |
| `run_query` | a builder query: `dataset`, `nights`, and optionally `calculations`, `filters`, `breakdowns`, `orders`, `havings`, `limit`, and `granularity` | Runs the query on the `agent` pool, records it in the history, and returns a table in display units with both links ([Running a query](query.md#running-a-query)) |
| `run_sql` | `sql`: one SELECT statement, up to 20,000 characters | Runs the statement read-only on the `agent` pool, records it in the history, and returns the rows in stored units ([Raw SQL](query.md#raw-sql)) |

### describe_datasets

An agent calls `describe_datasets` before it queries. The result is JSON text built from the registry ([Data model](data-model.md)):

```json
{"derived_version":1,"nights":{"from":"2030-01-01","to":"2030-01-31"},"filter_operations":{"number":["=","!=",">"]},"datasets":[{"name":"events","description":"…","grain":"2s","columns":[{"name":"duration","kind":"number","role":"metric","stored_unit":"s","display_unit":"s","description":"…"}]}]}
```

- A metric has a `stored_unit`, which `run_sql` reads, and a `display_unit`, which the app shows. They differ for flow (L/s and L/min) and volume (L and mL).
- An enum column lists its `values`.
- `filter_operations` lists the filter operations once for each kind of column, so the result stays under the 25,000-character cap.
- `nights` and `derived_version` come from `ImportedData` in `src/query/imported.ts`, which reads them in one statement on the `agent` pool. Both are null before the first import.

### run_query

`run_query` takes the fields of a query spec ([The query spec](query.md#the-query-spec)) without `v`. Its published input schema writes every column name as a plain string and is about 3,000 characters long. The full schema, `querySpec`, repeats each dataset's columns in every field and is about 20 times longer. Every connected agent would hold it in its context. `describe_datasets` gives the agent the names instead.

The handler checks the arguments with `parseSpec`. A wrong name returns `invalid_input` with the field's path and the dataset's valid names, so the agent can correct the call:

```
breakdowns[0]: Invalid option: expected one of "night"|"ts"|"session"|"hour_of_night"|"type"|"source"|"outside_mask_on"
```

The handler then calls `Runs.runSpec` with the agent's author, the same call that tRPC's `query.run` makes. `toTable` in `src/query/agent-table.ts` flattens the result into one table:

- A query without a granularity returns one row per group, with the breakdowns and then the totals.
- A query with a granularity returns one row per group and time bucket, with the bucket's start, the group's breakdowns, and the bucket's values. The rows are ordered by group rank and then by time.
- A metric's column name ends with its display unit, such as `P95(leak) (L/min)`.

A builder query takes filter values and returns results in display units, because its link opens the same query in the explorer, where a person reads display units. `run_sql` reads the tables directly, so its values are in stored units.

The tool's description gives three worked examples, and a test parses each one with `parseSpec`:

```json
{"dataset":"events","nights":{"last":30},"breakdowns":["type"]}
```

## Query results

A query tool returns one block of compact JSON text, defined by `agentResult` in `@airway/contract/api/agent`. `toolResult` in `src/mcp/result.ts` builds it, and writes each date or time as an ISO 8601 string:

```json
{"columns":["hour_of_night","COUNT"],"rows":[[2,14],[3,11]],"link":"…","short_link":"…","truncated":false}
```

Each row is an array instead of an object. The column names appear once, so the result has about 40% fewer characters.

`link` is the explorer link that opens the same query, and `short_link` is its `/s/<code>` form ([Links](explorer.md#links)). A SQL statement has only a `short_link`.

## Caps

A result has at most 200 rows and at most 25,000 characters. Every character takes up space in the agent's context, and an agent can't make good use of more than 200 rows.

`capForAgent(rows, budget)` applies both caps. It keeps the leading rows that fit and drops the rest, so every row in the result is complete. `budget` is the number of characters left from the 25,000 once the rest of the result is counted. `toolResult` measures the rest as the result's JSON with an empty `rows` array and the hint included.

A cut result has `truncated: true` and a `hint` that tells the agent to aggregate, filter, or narrow the night range. Only a cut result has a hint. A result is also cut when the service dropped rows before it called `toolResult`.
