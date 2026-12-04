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

## Tools

`buildServer` in `src/mcp/server.ts` registers every tool in `TOOLS`. Each tool lives in its own file under `src/mcp/tools/` and is built with `defineTool(spec, handler)` from `src/mcp/tool.ts`:

- `spec` supplies the fields that `tools/list` returns: the name, title, description, and a strict zod object for the input. The SDK checks a call's arguments against the input and rejects a call that doesn't match, before the handler runs.
- `handler(args, { services, author, signal })` calls a service and returns a `ResultAsync` with the text for the agent, or a `ToolError`. `signal` aborts when the client cancels the call.

A tool is a controller, like a tRPC procedure: it calls the same services ([Server](server.md#trpc)) and maps the result. A `ToolError` has a `kind` and a `message`. The server returns the message as the call's result with `isError` set, so the agent can correct the call and try again.

| Kind | Meaning |
|---|---|
| `query_error` | The statement failed, timed out, or was cancelled. For a failed statement, the message comes from Postgres. |
| `internal_error` | airway failed. The message tells the agent to try again later, and the log records the cause. |

Every tool is marked read-only and idempotent.

`defineTool` wraps each call. The call runs in a span named `tools/call <name>` and records its duration on the `mcp.server.operation.duration` histogram, both with `mcp.method.name` and `gen_ai.tool.name`. A failed call sets `error.type` to its kind. The wrapper logs one line per call with the tool, the outcome, and the duration. A handler that throws is a bug, so the wrapper logs the exception and returns `internal_error`. The span, the histogram, and the log omit arguments and results, because those contain queries and data.

| Tool | Input | What it does |
|---|---|---|
| `run_sql` | `sql`: one SELECT statement, up to 20,000 characters | Runs the statement read-only on the `agent` pool, records it in the history, and returns the rows in stored units ([Raw SQL](query.md#raw-sql)) |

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
