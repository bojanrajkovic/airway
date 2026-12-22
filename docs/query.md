# Query

How builder queries are written and compiled to SQL, and how SQL runs read-only.

## The query spec

A builder query is a JSON object called the spec. The spec names one dataset, the rows to read from it, and what to compute over those rows. The explorer's links, the builder, and the agent tools all write the same spec, and `parseSpec` in `@airway/contract/query/spec` checks each spec they write.

The spec uses Honeycomb's field names and operation names, because agents already know how to write Honeycomb queries.

```json
{
  "v": 1,
  "dataset": "events",
  "nights": { "last": 30 },
  "calculations": [{ "op": "COUNT" }],
  "filters": [{ "column": "type", "op": "=", "value": "obstructive_apnea" }],
  "breakdowns": ["hour_of_night"],
  "granularity": "night"
}
```

| Field | Value | Default |
|---|---|---|
| `v` | `1`, the spec's version | required |
| `dataset` | `nights`, `sessions`, `events`, `samples`, or `breaths` | required |
| `nights` | `{"last": n}` for the most recent n nights, or `{"from", "to"}` with two dates | required |
| `calculations` | Up to 10 of `{op, column}` | `[{"op": "COUNT"}]` |
| `filters` | Up to 20 of `{column, op, value}` | none |
| `filter_combination` | `AND` or `OR`, for the whole list | `AND` |
| `breakdowns` | Up to 3 columns to group by | none |
| `orders` | `{op, column, order}` for a calculation, or `{column, order}` for a breakdown | none |
| `havings` | Up to 10 of `{calculate_op, column, op, value}`, which keep the groups whose total passes | none |
| `limit` | The most groups to return, up to 1,000 | 100 |
| `granularity` | The time step to bucket by, or `auto` | none: totals only |

`parseSpec` returns the spec with every default filled in, or a list of issues. Each issue has the path of the wrong field, such as `filters[0].op`, and a message that lists what's allowed there. An unknown field is an issue too, so a misspelled clause isn't silently dropped.

### What the registry decides

The schema is generated from the [registry](data-model.md#columns) with one variant per dataset, so a spec can name only the columns of its own dataset.

- **Calculations.** `COUNT` takes no column. `COUNT_DISTINCT` takes any column. `SUM`, `AVG`, and the percentiles (`P001` to `P999`) take a metric. `MIN` and `MAX` take any number, integer, timestamp, or date column, and return a value of the column's kind. `columnsFor(dataset, op)` lists the columns an operation takes.
- **Filters.** A column's kind decides which operations a filter on the column can use ([`operationsFor`](data-model.md#columns)) and what the filter's value must be: a number, an integer, a boolean, one of an enum's values, a date, or a time. A time must carry its offset, such as `2026-06-01T02:00:00-04:00`. `in` and `not-in` take a list of up to 50 values, and `exists` and `does-not-exist` are written without a value.
- **Breakdowns.** A breakdown can be any dimension column or date column, such as `type` or `night`. `breakdownsFor(dataset)` lists them. The spec rejects timestamp columns, such as `ts`, `ended_at`, and `arrived_at`. Almost every row has a different timestamp, so each row would be its own group. To group rows by time, a query sets `granularity`. To group them by the hour of the night, it breaks down by `hour_of_night`, which `events`, `samples`, and `breaths` have.
- **Granularity.** The step can be the dataset's grain or longer. `nights` allows `night`, `week`, and `month`. The other four also allow `2s`, `30s`, `1m`, `5m`, `15m`, and `1h`. Each step covers a limited range ([Range limits](#range-limits)).

Numbers in filters and havings are in display units: a leak filter is in L/min ([Units](data-model.md#units)).

### Range limits

A query covers at most 3,660 nights, about ten years, however its range is written. A finer step covers fewer nights, so `parseSpec` refuses a fine step over a long range before any SQL runs:

| Granularity | Most nights |
|---|---|
| `2s` | 1 |
| `30s` | 7 |
| `1m` | 14 |
| `5m` | 31 |
| `15m` | 92 |
| `1h` | 366 |
| `night`, `week`, `month` | 3,660 |

`auto` picks the finest step that the dataset and the range allow and that satisfies

```
nights × 86,400 ÷ step seconds ≤ 300
```

The left side is how many buckets one group would get if the machine ran around the clock. The 300 is `AUTO_BUCKETS`, which is about as many buckets as a chart can show. To move the boundaries below, change only `AUTO_BUCKETS`, because each boundary follows from it and from each step's length in `STEP_SECONDS`.

| Nights | `auto` picks | Buckets at most |
|---|---|---|
| 1 | `5m` | 288 |
| 2 to 3 | `15m` | 288 |
| 4 to 12 | `1h` | 288 |
| 13 to 300 | `night` | 300 |
| 301 to 2,100 | `week` | 300 |
| 2,101 to 3,660 | `month` | 122 |

The shortest step for `nights` is `night`, so `auto` picks `night` for any range up to 300 nights. `granularityOf(dataset, spec)` returns the step that `auto` picks. The step depends only on the spec.

Each limit keeps one group's series to about 10,000 to 20,000 buckets for a machine that runs around the clock, and to about a third of that for ordinary nights. When a range is too long for its step, the issue names the limit and lists the steps that the range allows. `granularitiesFor(dataset, nights)` gives the same list to the builder.

### What must agree within a spec

- A calculation, a breakdown, or an order appears once.
- An order names a calculation of the same spec by its `op` and `column`, or a breakdown by its `column`.
- A having names a calculation of the same spec, and the having's value is of the kind that the calculation returns: a time or a date for `MIN` or `MAX` of a time or date column, and a number for every other calculation.

A function in `spec.ts` checks each of these and returns the problems it finds. The functions run after every field has passed its own check.

### How the schema is built

The schema is three levels of nested unions, and `spec.ts` builds each level by mapping over the registry. zod picks a union's member by one field, called the discriminator, so zod reports a wrong value at the field that holds it.

```mermaid
flowchart TD
  datasets["DATASETS"] -->|"specSchema, once per dataset"| spec["querySpec<br/>union on dataset"]
  spec --> calcs["calculations[]<br/>union on op, from calculationSchema"]
  spec --> filters["filters[]<br/>union on column"]
  filters -->|"filterSchema, once per column"| filter["one column's filter<br/>union on op"]
  filter --> compare["comparison: =, !=, >, >=, <, <=<br/>one value"]
  filter --> nulls["null check: exists, does-not-exist<br/>no value"]
  filter --> list["list: in, not-in<br/>up to 50 values"]
```

`filterSchema(column)` takes the operations that `operationsFor` returns for the column and the value type of the column's kind, then sorts the operations into the three shapes. For example:

| Column | Comparison | Null check | List |
|---|---|---|---|
| `type` (enum) | `=`, `!=` with one event type | yes | `in`, `not-in` with event types |
| `duration` (number) | all six, with a number | yes | none |
| `outside_mask_on` (boolean) | `=`, `!=` with a boolean | yes | none |

`filterSchema` includes the list shape only for a column with list operations, because `z.discriminatedUnion` throws when an option's `op` enum is empty.

`calculationSchema(dataset)` is a union on `op` with four shapes, and each shape lists the columns that its operations take. `COUNT` is written without a column, `COUNT_DISTINCT` takes any column, `SUM`, `AVG`, and the percentiles take a metric, and `MIN` and `MAX` take a column whose values can be ordered.

So for `{"dataset": "events", "filters": [{"column": "type", "op": ">"}]}`, zod picks the `events` spec by `dataset`, the `type` filter by `column`, and then finds no shape for `>`. The issue is at `filters[0].op` and lists `=`, `!=`, `exists`, `does-not-exist`, `in`, and `not-in`.

### Generated specs

`@airway/contract/query/arbitrary` has two fast-check arbitraries built from the registry. `specInput` generates a valid spec as a caller would write it, with optional fields left out at random. `spec` generates a parsed spec, with every default filled in. Tests of any code that takes a spec use both.

## Canonical form

`canonicalize(spec)` in `@airway/contract/query/canonical` rewrites a spec into its canonical form, so two specs that ask for the same thing share a link and a short code:

- Keys come in a fixed order.
- A field equal to its default is left out. `filter_combination` is also left out when there are fewer than two filters.
- Each `in` and `not-in` list is sorted, without repeats.
- Each time is written in UTC, so `02:00:00-04:00` and `06:00:00Z` are the same text.
- A filter or having that appears twice in the spec is written once.

Calculations, filters, breakdowns, orders, and havings keep the order they were written in. The builder's rows and the charts appear in the same order.

`canonicalJson(spec)` returns the canonical spec as compact JSON. A canonical spec is itself a valid spec, and parsing it gives the same canonical form again. The canonical spec can differ from the spec as first written, because `canonicalize` may reorder a list or rewrite a time.

## Results

`@airway/contract/api/query` defines what a builder query returns.

```ts
type QueryResult = {
  columns: ResultColumn[]; // the breakdowns, then the calculations
  groups: Group[];         // one per combination of breakdown values
  series?: {               // only with a granularity
    granularity: Granularity;
    rows: SeriesRow[];
  };
  truncated: boolean;
};
```

- **Columns.** Each has a key (`b0`, `b1` for breakdowns, then `c0`, `c1` for calculations), a label such as `hour_of_night` or `P95(leak)`, a kind, and, for a metric, its display unit.
- **Groups.** Each has its rank in the query's order, one value per breakdown, and one total per calculation. A total covers the whole night range. A query with no breakdowns has one group, or none when a having removes it.
- **Series.** The series has the step that the rows are bucketed by, and one row per group and time bucket. When the spec asked for `auto`, the step is the step that `auto` picked. Each row has the bucket's start, the group's rank, and one value per calculation. Rows are in group order, then time order. A bucket without any dataset rows is left out of the series. A bucket's start is an instant for steps under a night, and a date for `night` and longer steps.
- **Truncated.** `truncated` is true when there were more groups than the query's `limit`, or more than 10,000 series rows. The result leaves out the groups that were cut.

A value is a number, text, a boolean, an instant, a date, a local date and time, a time of day, or null. Numbers are in display units.

A SQL statement's result (`@airway/contract/api/sql`) is a table: named columns, each with a kind, and at most 10,000 rows. SQL reads the tables directly, so its numbers are in stored units.

## Compiling to SQL

`compile(spec, { zone, nights })` in `packages/server/src/query/compile.ts` turns a parsed spec into SQL. It takes the home time zone and the night range as two dates, so its caller resolves `{"last": n}` first. `compile` is pure. It reads only the spec, its two options, and the registry.

For this spec:

```json
{
  "v": 1,
  "dataset": "samples",
  "nights": { "from": "2026-01-01", "to": "2026-01-31" },
  "calculations": [{ "op": "P95", "column": "leak" }, { "op": "COUNT" }],
  "filters": [{ "column": "leak", "op": ">", "value": 24 }]
}
```

`compile` returns this statement, with the values `["2026-01-01", "2026-01-31", 0.4]`:

```sql
select percentile_cont(0.95) within group (order by "leak") as c0, count(*) as c1
from "samples"
where night between $1::date and $2::date and ("leak" > $3::float8)
```

It also returns one entry per output column, with the breakdowns first and then the calculations. Each entry has the column's key, label, kind, stored unit, and display unit.

Every value from the spec is a bound parameter. The SQL text comes only from the registry and from `compile.ts`, so two specs that differ only in their values compile to the same text.

### Columns

A plain column compiles to its quoted name. A computed column compiles to the SQL that the registry defines for it, in parentheses. When that SQL reads the home zone, as `hour_of_night` does, `compile` binds the zone as one parameter and every use refers to it.

The table name omits the schema, because the query pools set `search_path` to `derived`.

### Filters

The night range always applies. The filters follow it in one pair of parentheses, joined with `and` or `or`.

| Operation | SQL |
|---|---|
| `=` | `col = $n` |
| `!=` | `col is distinct from $n` |
| `<`, `<=`, `>`, `>=` | `col < $n`, and so on |
| `in` | `col = any($n)` |
| `not-in` | `(col <> all($n) or col is null)` |
| `exists` | `col is not null` |
| `does-not-exist` | `col is null` |

`!=` and `not-in` also match a row whose column is empty, so each is the exact complement of `=` and `in`. For example, the machine doesn't time hypopneas, and `duration != 10` on `events` still returns them. The four ordering operations exclude a row whose column is empty.

Each parameter has a cast that its column's kind decides, so Postgres reads every parameter's type from its cast. An `in` or `not-in` list binds as one array with the array form of the cast, such as `$3::int8[]`.

| Kind | Cast | Value bound |
|---|---|---|
| number | `float8` | the value in the stored unit |
| integer | `int8` | the value |
| boolean | `bool` | the value |
| enum | `text` | the value |
| timestamp | `timestamptz` | the ISO text |
| date | `date` | the ISO text |

An integer binds as `int8` because the spec accepts whole numbers past `int4`'s range.

### Calculations

Each calculation compiles to one aggregate, named `c0`, `c1`, and so on in the spec's order.

| Calculation | SQL |
|---|---|
| `COUNT` | `count(*)` |
| `COUNT_DISTINCT` | `count(distinct col)` |
| `SUM`, `AVG`, `MIN`, `MAX` | `sum(col)`, and so on |
| `P001` to `P999` | `percentile_cont(0.001)` to `percentile_cont(0.999)`, each `within group (order by col)` |

`percentile_cont` is exact. When the percentile falls between two values, it interpolates between them. When a query has several percentiles of one column, they compile to one `percentile_cont(array[0.5, 0.95])` and each calculation reads its element, such as `(...)[2]`. Postgres then sorts the column once for all of them.

### Groups

With breakdowns or havings, the statement groups the rows in an inner query, and an outer query keeps, ranks, and limits the groups. The outer query refers to each breakdown and calculation by its alias, so each expression is written once.

```sql
select * from (
  select "type" as b0, count(*) as c0,
         percentile_cont(0.95) within group (order by "duration") as c1
  from "events"
  where night between $1::date and $2::date
  group by b0
) g
where c1 > $3::float8
order by c0 desc nulls last, b0 asc nulls last
limit $4::int4
```

- **Breakdowns** compile like any other column and are named `b0`, `b1`, and `b2`. The rows with no value for a breakdown form a group of their own.
- **Havings** each compare a calculation's alias with a bound value, and `and` joins them. They use the filters' comparison operations, so `!=` also matches a group whose total is empty. A number is in the display unit and converts with `toStored`, as a filter's does. A having on a `MIN` or `MAX` of a time or date column binds ISO text.
- **Orders** from the spec rank the groups. With no orders in the spec, the first calculation ranks them, descending. Every breakdown that the spec didn't order follows, ascending. The breakdowns decide every tie, so a query returns the same ranks each time.
- **Empty totals** sort last in both directions. Postgres sorts them first in a descending order. A group with an empty total would then rank above every group that has a total.
- **The limit** binds as the spec's `limit` plus one. `classifyGroups(rows, { breakdowns, limit })` in `packages/server/src/query/result.ts` splits each row into a group with its rank. When the statement returns a row past the limit, `classifyGroups` drops the row and marks the result truncated.

A having can remove every group. A query with no breakdowns then returns an empty list of groups.

### Series

A spec with a granularity compiles to a second statement, the series. It returns one row per group and time bucket. Each row has the group's rank, the bucket's start, and each calculation. `compile` returns it beside the totals statement, with the step that `granularityOf` picked for the night range. Both statements run in one transaction, so they read the same snapshot.

```sql
with top as (
  select *, row_number() over (order by c0 desc nulls last, b0 asc nulls last) as rank
  from (<the grouped query>) g
  where <the havings>
  order by rank
  limit $n::int4
), buckets as (
  select "type" as b0, date_trunc('hour', ts, $1) as bucket, count(*) as c0
  from "events"
  where night between $2::date and $3::date
  group by b0, bucket
)
select top.rank, buckets.bucket, buckets.c0
from buckets
join top on buckets.b0 is not distinct from top.b0
order by top.rank, buckets.bucket
```

- `top` is the totals query with a rank column. Its limit is the spec's `limit`, without the extra row that the totals statement fetches, so the series covers only the groups in the result.
- `buckets` computes the buckets of every group, and the join keeps the rows of the top groups. The join uses `is not distinct from` so that a breakdown's empty values match. Postgres can't hash that comparison, so the grouping runs first and the join compares one row per group and bucket.
- A spec with no breakdowns and no havings has one group, so its series is the `buckets` query alone with a rank of 1. With a having and no breakdowns, the join condition is `true`, so the series is empty when the group fails the having.

`toSeriesRows(rows)` in `result.ts` turns the rows into the result's series rows.

Each step has one bucket expression:

| Step | SQL | Bucket's start |
|---|---|---|
| `2s`, `30s`, `1m`, `5m`, `15m` | `date_bin('<step>', ts, timestamptz '2000-01-01T00:00:00Z')` | an instant |
| `1h` | `date_trunc('hour', ts, $zone)` | an instant |
| `night` | `night` | a date |
| `week` | `date_trunc('week', night::timestamp)::date` | the week's Monday |
| `month` | `date_trunc('month', night::timestamp)::date` | the month's first day |

A week or month bucket uses the night's date, so a night that starts on Sunday evening belongs to the week that ends that Sunday. The cast to a plain `timestamp` makes the result independent of the session's time zone. Without the cast, Postgres converts the date to a `timestamptz` in that zone.

### Daylight saving time

A bucket shorter than a night starts at an instant, and each row belongs to the bucket that holds its instant. Two rows an hour apart fall in two buckets, even when the home zone's clock showed the same time for both.

- On the night the clocks go back, the home zone has 01:00 twice. The `1h` series has two buckets for it, an hour apart, and both show 01:00 in the home zone.
- On the night the clocks go forward, the home zone's clock skips 02:00. The series goes from the 01:00 bucket to the 03:00 bucket.

Only the `1h` step reads the zone. `date_trunc('hour', ts, $zone)` starts each bucket on the zone's clock. Without the zone, the hour buckets of a zone whose offset from UTC ends in 30 or 45 minutes would start at 30 or 45 minutes past the hour. The shorter steps count from a fixed UTC instant. Every zone's offset is a multiple of 15 minutes, so those buckets also start on the zone's clock.

### Units

The tables hold [stored units](data-model.md#units), and a spec's numbers are in display units. `compile` converts a filter's number with `toStored` before it binds the number, so a leak filter of 24 L/min binds 0.4.

`toDisplayRows(rows, columns)` in `packages/server/src/query/units.ts` converts a statement's rows to display units. A `SUM`, `AVG`, `MIN`, `MAX`, or percentile of a metric is in the metric's unit, so `toDisplayRows` converts it. A count has no unit, so `toDisplayRows` leaves it unchanged. It also leaves a `MIN` or `MAX` of an integer, time, or date column unchanged, because the result has that column's kind.

`toDisplayRows` matches cells to columns by position. The cells of a totals row are in the order of `compile`'s `columns`. A series row starts with the rank and the bucket, so its columns are two entries without a unit, then the calculations' entries.

## Running a query

`QueryService.run(spec, signal)` in `packages/server/src/query/query-service.ts` runs a parsed spec and returns a `QueryResult` with the `derived_version` of the tables it read. `WebChannel` builds one `QueryService` on the `api` pool, and `McpChannel` builds one on the `agent` pool.

```mermaid
flowchart TD
  S[parsed spec] --> N["resolveNights: the first and last night"]
  N --> C["compile: totals and series statements"]
  C --> R["QueryRunner.run: the statements, one snapshot"]
  R --> U["toDisplayRows: display units"]
  U --> Q["classifyGroups and toSeriesRows: QueryResult"]
```

- **Nights.** `resolveNights(range, now, zone)` in `packages/server/src/query/nights.ts` turns the spec's range into two dates. `{"last": n}` ends at last night, which is yesterday's date in the home zone, and starts n − 1 nights earlier. A range with two dates is used as written.
- **Statements.** `QueryService.run` passes both statements to [`QueryRunner.run`](#running-sql) in one call, so they read the same snapshot. A spec with no granularity has no series statement.
- **Version.** The same call reads `derived_version` from `derived.meta`, and a finding stores it with its snapshot ([Notes](notes.md#findings)). `query.run` and `query.tile` return only the `QueryResult` to the web app.
- **Series cap.** `run` adds a limit of 10,001 rows (`WEB_ROW_LIMIT` + 1) to the series statement. When the statement returns the extra row, `run` drops it and marks the result truncated. The rows are in rank order, so the dropped rows are buckets of the lowest-ranked groups.
- **Units.** `run` converts the totals and the series values to display units.

The `QueryService.run` span records the pool, the dataset, the number of nights, the number of filters, breakdowns, calculations, havings, and orders, the granularity, the number of groups and series rows, `truncated`, and `derived_version`. It never records a filter's or a having's value.

### Bucket rows

`QueryService.rows(selection, signal)` lists the dataset rows behind one group of a query. The web app calls it when a user clicks a row of the results table or a bucket of the chart. A selection (`BucketSelection` in `@airway/contract/api/procedures`) has the spec, the group's value for each breakdown, and optionally a bucket's start. The web app replaces a `{"last": n}` range in the spec with the `nights` dates from the query's result, so the rows come from the nights that the query read. A selection with a bucket needs a spec that has a granularity. The bucket is an instant for a step shorter than a night, and a date for any other step.

`compileRows` in `packages/server/src/query/compile-rows.ts` builds the statement. For a count of events by type and session, bucketed by hour, it compiles to:

```sql
select "night", "ts", "session", (extract(hour from ts at time zone $1)::int), "type", "source", "outside_mask_on", "duration"
from "events"
where night between $2::date and $3::date
  and date_trunc('hour', ts, $1) = $4::timestamptz
  and "type" is not distinct from $5::text
  and "session" is not distinct from $6::int8
order by ts
limit $7::int4
```

- **Columns.** The statement selects every registry column of the dataset, in registry order.
- **Filters.** The rows pass the spec's filters and are in its night range, as in the totals statement.
- **Group.** Each breakdown's expression is compared with the group's value using `is not distinct from`, so a group with an empty value matches the rows with no value.
- **Bucket.** With a bucket, the statement compares the series' [bucket expression](#series) with the bucket's start. The two 01:00 hours of a fall-back night start at different instants, so each lists only its own rows. `compileRows` also narrows the night range to the nights that can hold the bucket: the night of the bucket's date and the one before for an instant, and the bucket's own nights for a date. Without a bucket, the rows come from the whole night range.
- **Order and limit.** Rows are ordered by `ts`, or by `night` for the `nights` dataset. The statement returns up to 101 rows. `rows` keeps 100 and marks the result truncated when there was one more.

`rows` returns a `BucketRows`. Each row has its values in display units, its `night`, and its `ts`. A row of the `nights` dataset covers a whole night, so its `ts` is null. The `QueryService.rows` span records the pool, the dataset, the number of filters and breakdowns, whether the selection had a bucket, the number of rows, and `truncated`.

## Running SQL

`QueryRunner.run(statements, signal)` runs read-only SQL, such as builder queries and raw SQL. Each `QueryRunner` reads from one [pool](server.md#database-pools), `api` or `agent`. `run` borrows one connection from that pool, runs the statements in order, and returns each statement's rows. It records the pool's name on the caller's span as `db.client.connection.pool.name`.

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

### Rows

A row is an array with one value per column, because two columns of a result may share a name. Each value is parsed by its Postgres type, as [the pools do](server.md#database-pools). A value of any other type, such as `jsonb`, an array, or an `interval`, is the text that Postgres prints.

`QueryRunner.run` returns every row. A caller that needs a cap wraps its SQL with `wrapStatement(sql, cap)`, which returns `select * from (<sql>) q limit <cap + 1>`. The caller then passes the rows to `capRows(rows, cap)`, which keeps the first `cap` rows and sets `truncated` when there were more.

### Errors

`QueryRunner.run` returns `ran` with the results, or a `RunRefused`. It logs each `RunRefused` once. The kinds are:

| Kind | When | Log level |
|---|---|---|
| `sql_error` | Postgres rejected or failed a statement. `message` is Postgres's message, and `code` is Postgres's error code (SQLSTATE). | error or info, by code |
| `timeout` | A statement ran past the pool's `statement_timeout`. | warn |
| `cancelled` | The caller's signal aborted. | info |

The level of a `sql_error` depends on its code:

- `error` for a server problem, such as a full disk, corrupt data, or a missing permission.
- `error` for broken SQL, such as a syntax error or a missing table (classes 42 and 3F). airway writes most statements itself, so these codes usually mean a bug or a setup problem. A caller passes `brokenSqlLevel: "info"` if a person or an agent wrote the SQL, or if the statement reads a table that can be missing before the first import. `QueryRunner.run` then logs these codes at `info`.
- `info` for any other code, because the caller's input can cause it. For example, a division by zero returns 22012, and an attempted write returns 25006.

When the database is unavailable, `QueryRunner.run` throws an error, and `errorKind` returns `unavailable` for it. The error depends on the failure:

- When the pool can't provide a connection, `QueryRunner.run` throws the pool's [`ConnectionFailed`](server.md#database-pools).
- When the connection drops during a statement, it throws a `ConnectionFailed` with the message `database connection lost`.
- When Postgres ends the session or runs out of connection slots, or when a standby cancels the query so that it can keep replaying changes from the primary, it throws Postgres's own error.

`QueryRunner.run` treats only a plain `Error` as a dropped connection, because pg and Node's sockets throw a plain `Error` when a connection closes. A plain `Error` is an instance of `Error` itself, not of a subclass. `QueryRunner.run` rethrows an error from a bug in airway, such as a `TypeError`, and `errorKind` returns its class name.

`QueryRunner.run` doesn't log the errors that it throws. The [tRPC middleware](server.md#trpc), the [MCP tool wrapper](mcp.md#tools), `StatusService.readForAgent`, or the HTTP app's error handler logs them.

When a statement runs out of memory or disk space, `QueryRunner.run` returns `sql_error`, because one heavy query can cause the failure. The `sql_error` includes Postgres's message, which an agent needs to fix the query.

A value that its type can't represent, such as an `infinity` timestamp or an `int8` past 2^53, is a `sql_error` with the parser's message and no `code`. Casting the column to `text` returns the value as text.

### Cancellation

When the signal aborts, `QueryRunner.run` returns `cancelled` at once and closes the connection that was running the statements. The `api` and `agent` pools set `client_connection_check_interval` to 1 second, so Postgres checks the connection every second while a statement runs. If airway has closed the connection, Postgres ends the statement. Without the setting, the statement would run until it finished or reached its timeout.

- `QueryRunner.run` closes the connection instead of calling `pg_cancel_backend`, because `pg_cancel_backend` works only on the server that runs the statement. When a host name resolves to several servers, a second connection can reach a different server.
- airway must connect to Postgres directly. A connection pooler can keep its Postgres connection open after airway disconnects, and Postgres would then keep running the statement.
- If the signal has already aborted, `QueryRunner.run` returns `cancelled` without borrowing a connection. It also returns `cancelled` if the signal aborts while the call waits for a free connection. The pool can't withdraw a connection request, so `QueryRunner.run` releases the connection as soon as the pool provides it.

### Connections

A connection goes back to its pool after a `sql_error` or a `timeout`, because both leave it usable. `QueryRunner.run` removes a connection from the pool after an abort, because it has already closed that connection. It also removes a connection whose `rollback` or `discard all` failed. The pool opens a replacement on its next query.

### Raw SQL

`SqlService.run(text, { cap, signal })` in `packages/server/src/sql/sql-service.ts` runs one statement from the SQL view or an agent, and returns a `SqlResult`. `WebChannel` builds one `SqlService` on the `api` pool, and `McpChannel` builds one on the `agent` pool.

`SqlService.run` removes white space and semicolons from the end of the text, wraps the text with `wrapStatement`, and passes it to `QueryRunner.run`. Only a statement that works inside `select * from (...)` runs: `SELECT`, `WITH ... SELECT`, `VALUES`, and `TABLE`. `EXPLAIN` and `SHOW` return Postgres's syntax error as a `sql_error`.

The caller passes the row cap, which is 10,000 rows for the web app (`WEB_ROW_LIMIT`) and 200 for an agent (`AGENT_ROW_LIMIT`).

Each result column has a name and a kind. The kind comes from the column's Postgres type, through the [type table](server.md#database-pools) that also parses the values:

| Kind | Postgres types | Value |
|---|---|---|
| `number` | `int2`, `int4`, `int8`, `oid`, `float4`, `float8`, `numeric` | number |
| `boolean` | `bool` | boolean |
| `timestamp` | `timestamptz` | `Temporal.Instant` |
| `datetime` | `timestamp` | `Temporal.PlainDateTime` |
| `date` | `date` | `Temporal.PlainDate` |
| `time` | `time` | `Temporal.PlainTime` |
| `text` | every other type | the text that Postgres prints |

A builder query converts its numbers to display units. `SqlService.run` returns them in [stored units](data-model.md#units), as the tables hold them.

Each call runs in a `SqlService.run` span with these attributes:

| Attribute | Value |
|---|---|
| `db.client.connection.pool.name` | `api` or `agent` |
| `airway.sql.rows` | the number of rows returned |
| `airway.sql.truncated` | whether the statement had more rows than the cap |
| `error.type` | `sql_error` or `timeout` when the call returns one, or the name that [`errorKind`](observability.md#traces) returns when the call throws |

When `QueryRunner.run` closes the connection after an abort, it adds a `query.connection_closed` event to the span. The Postgres client span beneath it records the SQL text in [normalized](observability.md#traces) form.

## Short links

Every builder query and SQL statement that someone runs gets a short link, `/s/<code>`. `LinkStore` stores and resolves short links in the `notes.short_links` table.

- **Codes.** `shortCode(target)` in `@airway/contract/query/short-code` makes the ten-character code from a SHA-256 hash of the target: a spec's [canonical JSON](#canonical-form), or a statement's text without the white space at its ends. The same target always gets the same code.
- **`shorten(target)`** inserts the row with `on conflict do nothing`, reads the row back, and returns the code. Concurrent calls with the same target leave one row. If the stored row contains a different target, `shorten` throws `CodeCollision` and leaves the row unchanged. Two targets share a code with a chance of about 1 in 2^50.
- **`resolve(code)`** returns the stored spec or statement. A stored spec goes back through `parseSpec`. An unknown code returns `not_found`, and so does a spec that no longer parses, for example after the registry drops a column.
- **`forSpec(spec, code)`** returns a builder run's two links as absolute URLs under [`AIRWAY_PUBLIC_URL`](configuration.md). `link` opens the explorer with the spec in the URL, and is null when that URL would be longer than `LINK_LIMIT`. `shortLink` is the `/s/` link. A statement has no explorer link, so **`forSql(code)`** returns only its `shortLink`.

## History

Each run that a person or an agent starts adds one row to `notes.query_history`: the short code, the author and channel, the time, the row count, and whether the result was truncated.

`RunService` runs a query and records it:

```mermaid
flowchart TD
  A["runSpec or runSql"] --> L["LinkStore.shorten: the code"]
  L --> R["QueryService.run or SqlService.run, on the channel's pool"]
  R -->|ok| H["HistoryStore.record: one row"]
  H --> O["the result and its links"]
  R -->|error or cancelled| E["the error, and no history row"]
```

- **Channel.** A web run uses the `api` pool and returns up to 10,000 SQL rows. An agent's run uses the `agent` pool and returns up to 200.
- **Row count.** A builder run records its number of groups plus its number of series rows. A SQL run records its number of rows.
- **Failed runs.** The short link is stored before the query runs, so a run that fails or is cancelled leaves only its link row. The next run of the same target reuses the link row.

`HistoryStore.list({ before, limit })` returns a page of runs, newest first, each with the spec or statement that it ran. `before` on the page is the id to pass for the next page, and is null on the last page. A run whose stored spec no longer parses is left out of the page.

The short-link and history methods each run in a span:

| Span | Attributes |
|---|---|
| `LinkStore.shorten` | `airway.link.kind` (`spec` or `sql`) and `airway.link.code` |
| `LinkStore.resolve` | `airway.link.code`, and `airway.link.kind` when the code has a link |
| `HistoryStore.record` | `airway.link.code`, `airway.channel`, `airway.history.rows`, and `airway.history.truncated` |
| `HistoryStore.list` | `airway.history.entries`, the number of runs on the page |

When a method throws, its span records the kind of error as `error.type` ([Observability](observability.md#traces)). For example, `error.type` is `code_collision` for a code collision and `unavailable` for a failed connection.
