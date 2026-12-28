# MCP

This page describes the MCP server and the tools that agents can call.

## Endpoint

The server speaks MCP over streamable HTTP at `/mcp`. The identity check runs in front of it, so every call has an author on the `mcp` channel ([Auth](auth.md)). The server offers tools only.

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

airway builds a new, stateless MCP server for each request, so a client can keep working after airway restarts without reconnecting.

## Instructions

A client reads the server's instructions when it connects. They say whose data this is and how to use the tools:

- They include the patient's age but leave out the birth date. A name and a birth date together identify a minor, and an agent sends everything it reads to its model provider.
- They include the AASM rule set that applies at the patient's age, so the agent picks the right thresholds.
- They stay under 1,500 characters, because every connected agent holds them in its context.

A failed or slow database read doesn't stop a client from connecting. The instructions then say that airway couldn't read its data, and that tool calls may fail.

## Tools

An agent can call these tools:

- **To read:** `describe_datasets`, `run_query`, `run_sql`, `summarize_nights`, `open_waveform`, `list_notes`, `get_note`, and `list_note_versions`
- **To write:** `add_note`, `update_note`, and `save_finding`

Each tool's own description tells the agent when to call it and what it returns.

To add a tool, define it with `defineTool` and add it to `TOOLS`. A tool is a controller, like a tRPC procedure: it calls a service and maps the result ([Server](server.md#trpc)). When a procedure does the same job, build the tool's input from that procedure's schema with `createAgentInput`. The tool and the web app then run the same checks, and the agent still gets snake_case names and ISO dates.

A failed call returns a message that helps the agent correct the call and try again. When airway itself fails, the agent gets a general `internal_error` and the log records the cause. Spans, metrics, and logs leave out arguments and results, because those contain queries and data.

### run_query

The published input takes column names as plain strings. The full schema of a [query spec](query.md#the-query-spec) lists every dataset's columns in every field, which makes it about 20 times longer. Every connected agent would have to hold that in its context. The agent gets the names from `describe_datasets` instead. airway still checks each call against the full schema, and the error for a wrong name lists the valid names.

The schema for `where` refers to itself, because a [filter group](query.md#filter-groups) can contain groups. A schema that spells out each level would be about nine times longer. The self-referencing schema can't limit how deep groups nest, so `parseSpec` checks the depth.

A `run_query` result also has `totals`, which maps each calculation's column name to its value over every row that the query matches. An agent can't compute these values from the groups, because percentiles don't combine and the limit can leave groups out.

`run_query` takes and returns display units, because its link opens the same query in the explorer, where a person reads display units. `run_sql` reads the tables directly, so its values are in stored units. When a statement selects a metric unchanged, `run_sql` adds the unit to the column's name, such as `leak_p95 (L/s)` ([Raw SQL](query.md#raw-sql)).

### run_sql

Agents often group samples into a short list, such as the stretches of high leak, and then check each event against that list. When the list is a common table expression (CTE), Postgres can merge the CTE into the query that uses it and recompute the list for every event. The statement can then reach the [time limit](server.md#database-pools). The description of `run_sql` tells agents to declare such a CTE `AS MATERIALIZED`, so Postgres computes it once.

The advice covers only short lists. A materialized CTE has no indexes, so a CTE that returns most of `samples` is slower when it's materialized.

### summarize_nights

`run_query` can't combine nights the way the trends page does. Its average of `ahi` counts a two-hour night the same as a nine-hour one. `summarize_nights` weights each night's AHI by its hours of use, and returns the figures of the trends page ([Trends](trends.md#how-nights-combine)).

By default, `summarize_nights` returns the machine's AHI and the [adjusted AHI](scoring.md#the-adjusted-ahi). Its description tells the agent to give the machine's AHI first, because the adjustment is airway's own, and the machine's AHI is the number that other software shows.

### Notes

An agent can add and edit notes but can't delete them. The web app labels an agent's notes and edits with "Agent for" and the person's first name.

`list_notes` cuts a long body, and `update_note` replaces the full body. If an agent edited the cut text and sent it back, the edit would delete the rest. The agent calls `get_note` first, which returns the full body even when the result is longer than the [character limit](#caps).

An agent can undo an edit when the person asks. `list_note_versions` returns each [version](notes.md#tables) that an edit replaced, and `get_note` returns one of them in full. The agent then sends the old text to `update_note`, which saves it as a new edit.

`update_note` is the only tool with `destructiveHint` set, because it can replace what a person wrote. A client can use the hint to ask the person before each edit. An edit fails with `conflict` when the note changed after the agent read it ([Notes](notes.md#two-edits-of-one-note)).

## Caps

A result has at most 200 rows and 25,000 characters. Only `get_note` can go over the character limit, when a note's body is long. Every character takes space in the agent's context, and an agent can't make good use of more than 200 rows.

airway drops whole rows from the end, so every row in the result is complete. A truncated result has `truncated: true` and a hint that tells the agent to aggregate, filter, or narrow the night range.
