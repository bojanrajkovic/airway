# Explorer

This page describes how the explorer runs, links, and charts queries.

The explorer has two views: a query builder at `/explore` and a SQL editor at `/explore/sql`. The switch between them is a pair of links instead of tabs, because each view has its own URL. On a wide page, the side panel with the rows and the query history is a column. On a narrower page, the panel is a modal dialog. A dialog must trap focus and a column must not, so React code makes the choice instead of a CSS media query.

## Draft and Run

The builder edits a draft, which is a copy of the query in the page's React state. The URL stores the applied query, which is the query that last ran. Run or Shift+Enter writes the draft to the URL, which makes it the applied query.

```mermaid
flowchart TD
  url["URL ?q= (applied query)"] -->|query.run| results["charts, table, Rows, History"]
  url -->|"starts the draft; a new URL starts it again"| draft["draft (always a valid spec)"]
  edits["builder edits"] --> draft
  draft -->|"Run or Shift+Enter"| url
  draft -->|"differs from the applied query"| edited["Edited, not run yet; results at half opacity"]
```

The draft is always a valid spec. Each edit goes through the contract's `parseSpec`, and the draft changes only when `parseSpec` accepts the result. The builder asks the contract instead of checking edits itself, so the rules about datasets, columns, and operations exist in one place.

Run always calls the server, so each successful Run adds a row to the query history. Back, Forward, a History entry, and a link reuse the result when the browser still has it in its cache.

A draft's link can be longer than the [4,000-character cap](#links). For such a draft, Run calls `query.run` first and then opens the short link that the server returns. The short link's page reads the result from the cache, so the query runs once.

A range such as the last 30 nights ends at last night. The builder shows the range's dates, and the server computes them again when the query runs. Both get last night from the contract's `getLastNightKey`, so they agree.

The first order in a query ranks the groups, and each later order breaks ties. An order's popover has a Move earlier button at the top left and a Move later button at the top right. Each button swaps the order with the one next to it. While either button has focus, the Left and Right arrow keys move the order too. The arrow keys move the order only from these buttons, because the Sort by select and the Direction toggle also respond to Left and Right.

The Filters row reads as a sentence, with brackets around each [group](query.md#filter-groups):

```text
type = Hypopnea  and  ( duration ≥ 10 s  or  hour_of_night < 4 )
```

Each word between two filters is a button that changes `and` to `or`, or `or` to `and`. In a group of two, the button changes the group's word. In a larger group, the button puts brackets around the two filters beside it and joins them with the other word. A word is disabled when the change would nest groups deeper than the query spec allows.

A press can leave brackets that don't change which rows match, as in `A or (B or C)`. The draft keeps them, because they determine what the next press changes. Pressing the first `or` restores `A and (B or C)`. Without the brackets, the same press would produce `(A and B) or C`. Run removes these brackets and any repeated filters.

Only filters beside each other can form a group, so a filter's popover has the same move buttons as an order's popover. A filter moves past the filter next to it, into the group next to it, or out of its own group. In `A and (B or C)`, the Move later button on A is disabled. Moving A into the brackets would change the query to `A or B or C`, and the opposite move couldn't restore the brackets.

Each filter's chip has its own `TagGroup`, because Tab moves focus out of a `TagGroup`. If all the chips shared one, Tab would skip the words between them.

The builder uses move buttons instead of dragging because they work the same way with a mouse, touch, and the keyboard. React Aria's `TagGroup`, which renders the chips, also doesn't support drag and drop.

## Results

### Running the query

`query.run` adds a history row on each call. The page therefore turns off TanStack Query's automatic refetches and retries, and a query runs again only when the reader asks.

When a query has breakdowns, the table also has an "All groups" row. It covers every row that the filters match, including the rows of groups that a having or the limit leaves out. The browser can't compute that row from the groups, because it can't combine their percentiles or distinct counts. Instead, the page sends a second query without the breakdowns through `query.tile`, which skips the query history.

```mermaid
sequenceDiagram
  participant Page as Explorer page
  participant Server
  Page->>Server: query.run
  Page->>Server: query.tile without the breakdowns, when the query has breakdowns
  Server-->>Page: groups and series
  Server-->>Page: one group with the totals across all groups
  Page->>Server: summary.settingsChanges and notes.list for the result's nights
  Server-->>Page: settings changes and notes
```

The settings changes and notes become [markers](charts.md#markers) on the charts. The page asks for them last because it needs the result's nights. When the "All groups" row, the settings changes, or the notes fail to load, the results stay on screen and a line under them shows the error.

### Chart lines

Each calculation has its own chart, with a line per group. A chart draws the first ten groups, and the table lists every group. A calculation that returns a time or a date, such as `MAX(ts)`, appears only in the table.

A query result leaves out a bucket that has no rows. With a step of a night, a week, or a month, the web app adds the bucket back. COUNT, COUNT_DISTINCT, and SUM are 0 in an added bucket, because a count or a sum over no rows is 0. Every other calculation has no value there, so its line breaks. With a shorter step, every line breaks across the empty buckets.

The y axis starts at 0, so a small change doesn't fill the chart's height. When a value is below 0, ECharts fits the axis to the values.

When the only breakdown is the event type, each line has its event type's color, so a type looks the same everywhere in the app. Four of the ten series colors are the same as the four event colors. An event type without its own color, such as an arousal, uses one of the other six, so it can't look like another type. With any other breakdown, a group's color depends on its rank.

### Results area

The builder, the SQL view, and a [finding's snapshot](notes.md#findings) share one layout: a line that says when the query ran, then the charts, then the table. The charts point screen readers to the table, because a chart is a canvas that they can't read.

The server truncates a builder result for one of two reasons, and the banner says which:

- The query matches more groups than its limit. The table and the charts leave the rest out.
- The series has more than 10,000 rows. The table is complete, and the charts are missing points for the groups at the bottom of it.

### SQL results

A [SQL result](query.md#raw-sql) has columns and rows, with no groups or steps, so the explorer decides from the values whether to chart it. A statement gets charts when its result has:

- a date or time column, which becomes the x axis;
- a number column;
- at least two rows with a time, and no two rows with the same time.

Each number column gets its own chart, because the columns can differ in scale, such as a count beside a leak rate. A metric that the statement selects unchanged has a [unit](query.md#raw-sql). The table's header, the chart's heading, and the chart's tooltip show the unit, and each number has the number of decimals that the registry sets for the metric. For any other number column, the view omits the unit and shows up to three decimals. All the numbers are in [stored units](data-model.md#units), so `leak_p95` and an expression such as `leak_p95 * 2` are both in L/s.

### Selection

A click on a chart point or a table row selects a group, and the Rows tab lists the dataset rows behind it.

```mermaid
flowchart LR
  chart["click on a chart, or arrow keys and Enter"] -->|"group and bucket"| select["selection"]
  row["click on a table row"] -->|"group, every bucket"| select
  select --> mark["the charts mark the bucket, and the table marks the row"]
  select --> tab["Rows tab"]
  tab -->|"query.rows with the result's nights and step"| server["server"]
  server -->|"rows"| tab
```

The Rows tab sends the nights and the step of the result on screen, not the ones in the query. "The last 30 nights" and an `auto` step can mean something else by the time the reader clicks, and the rows must come from the bucket that the chart shows.

The selection isn't part of the URL, so a link opens the query with nothing selected.

## SQL view

A SQL statement has only a short link, which the server returns after it runs the statement. Run on an edited draft therefore runs the statement first and then opens its link.

```mermaid
flowchart TD
  link["/s/code (the statement that ran)"] -->|"sql.run, once"| results["charts and table"]
  link -->|starts the draft| draft["draft text"]
  blank["/explore/sql"] -->|empty draft| draft
  draft -->|"Run or Shift+Enter with an edited draft"| run["sql.run"]
  run -->|short link| link
  run -->|error| message["the server's error beside Run"]
  draft -->|"Run with an unchanged draft"| again["sql.run again"]
  again --> results
```

The linked page reads the result from the cache, so the statement runs once. When the run fails, the URL and the draft stay as they are.

## URL state

`/explore` reads its query from the `q` search param, which holds the query's [canonical JSON](query.md#canonical-form), percent-encoded.

```mermaid
flowchart TD
  url["/explore?q=text"] --> read["read q as text"]
  read -->|no q| fresh["the page with a new query"]
  read -->|valid spec| canonical{"q is the spec's canonical JSON?"}
  canonical -->|no| redirect["redirect, replacing the history entry, to the canonical q"]
  redirect --> url
  canonical -->|yes| page["the page with that spec"]
  read -->|unreadable| panel["a panel with the issues and the link's text"]
```

The redirect gives each query one URL. It replaces the history entry, so the Back button skips the old URL.

The router keeps `q` as text in both directions. TanStack Router's default parser would turn the JSON into an object, and its default writer would quote the text again. Because `q` stays text, a link that the server builds opens unchanged, and the page can show the text of a link that it can't read.

## Links

A builder query has two links, both made from its [canonical form](query.md#canonical-form). A SQL statement has only the short one.

| Link | Form | Made by |
|---|---|---|
| Full | `/explore?q=<canonical JSON>`, percent-encoded | `toExploreUrl(spec)` in `@airway/contract/query/link` |
| Short | `/s/<code>` | `computeShortCode(target)` in `@airway/contract/query/short-code` |

The full link contains the whole query. A person or an agent can read and edit it, and the page parses the query from the link without a database lookup.

A full link is capped at 4,000 characters of path and query. Node rejects a request whose headers, request line included, exceed 16 KB in total. The cap reserves the rest of that 16 KB for cookies and the identity proxy's headers. For a query over the cap, the short link is the only link to share.

### Opening a short link

Opening a short link runs what it stores, unless the browser still has the result in its cache. The run adds a row to the history, and the URL stays at the short link.

```mermaid
flowchart TD
  url["/s/code"] --> resolve["links.resolve(code)"]
  resolve -->|builder query| page["the builder view runs the query"]
  resolve -->|SQL statement| sql["the SQL view runs the statement"]
  resolve -->|"invalid or unknown code"| missing["the not-found page"]
```
