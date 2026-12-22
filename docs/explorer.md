# Explorer

This doc describes the explorer page, its links, and the query history.

## Layout

`ExplorerLayout` (`src/explore/ExplorerLayout.tsx`) lays out the page's areas and contains only markup and CSS. The route passes each area's content as a prop.

```mermaid
flowchart LR
  subgraph page["page column"]
    direction TB
    title["title row: Explore, Builder | SQL"] ~~~ editor["editor area"] ~~~ actions["action row"] ~~~ results["results area"]
  end
  page ~~~ panel["side panel: Rows | History"]
```

- The title row has the `<h1>` and two links. Builder goes to `/explore`, and SQL goes to `/explore/sql`. Each page passes its view to `ExplorerLayout` as `current`, and that view's link has `aria-current="page"`. The page passes it because a short link's URL contains neither view's path. Builder and SQL are links instead of tabs because each view has its own URL.
- The editor area contains the [builder](#draft-and-run) in the builder view and the text area in the [SQL view](#sql-view).
- The action row is under the editor area and has the Run button. The builder view adds the [Link menu](#sharing), and the SQL view adds a "Copy short link" button.
- The results area shows the [results](#results) of the link's query. A page without a query shows the "No results yet" empty state.
- In the builder view, the side panel (`src/explore/SidePanel.tsx`) has the Rows and History tabs. The Rows tab lists the [selected rows](#rows-panel), and the History tab lists the [query history](#history-panel). In the SQL view, the side panel shows only the query history.

Two components render `ExplorerLayout` and pass it each area's content:

- `ExplorerPage` (`src/explore/ExplorerPage.tsx`) renders the builder view. `/explore` passes it the spec from `q`, or null when the link has no `q`. `/s/$code` passes it the spec that its [short link](#opening-a-short-link) stores.
- `SqlView` (`src/explore/SqlView.tsx`) renders the SQL view. `/explore/sql` passes it null, and `/s/$code` passes it the SQL statement that its short link stores.

When `/explore` can't read `q`, the route renders the `<h1>` and the [unreadable-link panel](#url-state) in place of the layout.

The side panel has three placements:

| Viewport width | Placement | How it opens |
|---|---|---|
| 1024 px and wider | A 340 px column on the right, with a rule on its left | Always shown |
| 640–1023 px | A drawer on the right edge, up to 420 px wide | A button at the right end of the action row. It reads "Rows and history" in the builder view and "History" in the SQL view. |
| Below 640 px | A sheet at the bottom, 75% of the viewport tall | The same button |

`ExplorerLayout` reads the width with `useMediaQuery("(width >= 1024px)")` from `src/lib/useMediaQuery.ts`. At 1024 px and wider it renders the panel in an `<aside>`. Below that it renders the button, which opens the same panel in the `Modal` and `Dialog` from `src/ui/aria/`. `panelLabel` is the button's text and the accessible name of the dialog and the `<aside>`. A modal traps focus and dims the page behind a scrim, and the docked column must leave focus and the page alone. CSS can't turn focus trapping on or off, so `ExplorerLayout` chooses between the two in React. CSS places the modal as the drawer or the sheet. The dialog closes with its × button, with Escape, or with a tap outside it, and focus returns to the button. `ExplorerPage` holds the dialog's open state and passes it to `ExplorerLayout` as `panelOpen`, so a selection can open the dialog.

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

- `ExplorerPage` holds the draft in React state. It starts from the applied query, or from `newQuery()` in `src/explore/draft.ts` when the URL has no query. `newQuery()` returns a COUNT of `nights` over the last 30 nights, with the step `auto`. The routes set `ExplorerPage`'s React key to the query's canonical JSON, so a new URL remounts the page with a new draft.
- The draft is always a valid spec. Each edit calls a function in `draft.ts`, which returns a spec that `parseSpec` accepts or the issues that `parseSpec` found. The draft changes only when the function returns a spec.
- Run, or Shift+Enter anywhere in the builder, navigates to `/explore` with the draft's canonical JSON as `q`, even on a `/s/$code` page. Plain Enter doesn't run. The Limit field saves its text when it loses focus. Shift+Enter blurs the focused field before the run, so the run uses the number in the Limit field.
- Run always calls `query.run`, so each Run adds a history row. Back, Forward, opening a History entry, and opening a link reuse a cached result.
  - When the draft is unchanged on `/explore`, Run calls `query.run` for the applied query and `query.tile` for the "All groups" row. The old results stay on screen until the new ones arrive. `runOptions` sets `staleTime: Infinity` and turns off refetching on focus and reconnect, so only Run repeats a query.
  - Otherwise, Run removes the draft's cached result before it navigates, so the page runs the draft even if the draft ran earlier in the session.
- When the draft's link would be longer than the [4,000-character cap](#links), `toExploreUrl` returns `too_long`, and Run calls `query.run` before it navigates. When the run returns, the page opens the run's short link, `/s/<code>`. From the start of the run until the short-link page opens, the Run button reads "Running…" and is disabled. The short-link page reads the result from the cache, so the query runs once and adds one history row. `useLinkRun` runs the draft and opens the link. The [SQL view](#sql-view) runs a statement through `useLinkRun` too. A run that ends after the user leaves the page doesn't open its link. When the run fails, the URL stays as it is, and the server's error shows beside Run until the next Run or edit. On the draft's `/s/<code>` page, Run on an unchanged draft over the cap runs the query again and keeps the old results on screen, as it does on `/explore`.
- While the draft's canonical JSON differs from the applied query's, the page shows "Edited, not run yet" beside Run and draws the results at half opacity. The charts and the table stay clickable. On a page without a query, the results area shows the empty state, and the draft never counts as edited.
- Below 640 px, the action row hides the "or Shift+Enter" text. The "Edited, not run yet" text and a failed run's error are each on their own line under the row's buttons.

`Builder` (`src/explore/Builder.tsx`) renders the builder's rows. Each row has a label column and a content column, with a dotted rule between rows. Below 640 px, the label is above the content. The builder has these rows:

- **Dataset.** A select with the five datasets: nights, sessions, events, samples, and breaths. `switchDataset(spec, dataset)` in `draft.ts` moves the draft to the new dataset. It validates each calculation, filter, breakdown, order, and having against the new dataset with `parseSpec`, which reads the contract's registry. It removes the clauses that fail, and the orders and havings that name a removed calculation. When it removes every calculation, it adds a COUNT. A step that the new dataset doesn't allow becomes `auto`. A line under the row lists what the switch removed or reset, such as "Removed unsupported clauses: P95(duration), filter on duration.", or "Step changed to Auto because nights doesn’t have a 15m step." The line stays until the next edit.
- **Calculations.** A [clause row](#clause-rows) with a chip for each calculation, up to 10. A chip shows the calculation's label and the unit of its values, such as `P95(duration) · s`. A calculation whose values have no unit, such as a COUNT, shows only its label. The chip's editor is `CalculationEditor`, with two fields:
  - **Operation** is a select with every operation. It disables COUNT when another calculation is a COUNT. It disables any other operation when the other calculations already use that operation with every column that it can use.
  - **Column** is a combo box with the columns that `columnChoices` returns for the operation. The editor hides the field for COUNT, which takes no column. Each option is a `ColumnOption`, which shows the column's name and unit, with the registry's description under them. Typing filters the options by name.
  - Choosing an operation keeps the chosen column if the operation can use it, and clears the field otherwise. The draft changes when the two fields together form a calculation that `setCalculation` accepts. Until then, an existing chip keeps its calculation, and a new calculation gets a chip when the fields form a valid calculation.
  - A query needs a calculation, so a COUNT that is the only calculation can't be removed. Its chip hides the × button, and its editor hides the Remove button. Removing any other sole calculation replaces it with a COUNT.
- **Filters.** A clause row with a chip for each filter, up to 20. `filterLabel` in `labels.ts` writes the chip's text, such as `duration ≥ 10 s`. The chip's editor is `FilterEditor`, with three fields:
  - **Column** is a combo box with every column of the dataset. Choosing a column clears the value. The operator stays if the column allows it, and otherwise it becomes `=`.
  - **Operator** is a select with the operators that the contract's `operationsFor` returns for the column.
  - `FilterValue` (`src/explore/FilterValue.tsx`) renders the value input, which depends on the column and the operator:
    - A number, date, or time column has a [`ValueField`](#value-fields).
    - For `in` and `not-in` on a column of whole numbers, `NumberChips` (`src/explore/NumberChips.tsx`) lists the numbers as chips. Enter in its field adds the typed number, and so does moving focus out of the field. The field ignores a number that's already in the list. At 50 numbers, the field is disabled.
    - A column with fixed values has a select that lists each value by its name. The draft holds the registry's spelling. For `in` and `not-in`, the select takes several values.
    - A yes/no column has a switch, whose label reads "True" or "False". A switch always shows a value, so choosing a yes/no column starts the filter as true.
    - The editor hides the input for `exists` and `does-not-exist`.
  - Changing between a comparison and a list operator keeps the value. One value becomes a list of one, and a list becomes its first value.
  - The draft changes when the fields form a filter that `setFilter` in `draft.ts` accepts. Until then, an existing chip keeps its filter.
  - While the query has two or more filters, the row ends with a toggle between "Match all" and "Match any". "Match all" combines the filters with AND, and "Match any" combines them with OR. A draft with one filter can still have its combination set to OR, because a link can include OR for a query with one filter, and removing a filter leaves the combination unchanged. When `setFilter` adds a query's second filter, it sets the combination to AND, so the toggle starts on "Match all".
- **Breakdowns.** A clause row with a chip for each breakdown, up to 3. A chip shows the breakdown's column, such as `type`. The chip's editor is `BreakdownEditor`, with one Column combo box. The combo box lists the columns that `breakdownChoices` returns, and each option is a `ColumnOption`. Choosing a column changes the draft through `setBreakdown` and closes the editor.
- **Having.** A clause row with a chip for each having, up to 10. A having compares one calculation with a value, such as `COUNT > 5`, and the server returns only the groups that pass every having. The builder shows this row while the query has breakdowns, because a query without breakdowns has one group. It also shows the row for a query that already has a having. `havingLabel` in `labels.ts` writes the chip's text, such as `COUNT > 5` or `AVG(leak) ≥ 24 L/min`. The chip's editor is `HavingEditor`, with three fields:
  - **Calculation** is a select with the query's calculations. A new having starts on the first one.
  - **Operator** is a select with the comparisons: `=`, `≠`, `>`, `≥`, `<`, and `≤`. A new having starts on `>`.
  - The value is a [`ValueField`](#value-fields) for the kind of value that the calculation returns: a date for MIN or MAX of a date column, a time for MIN or MAX of a time column, and a number for every other calculation. A number field's label has the calculation's display unit. A count's field accepts decimals, because the contract accepts any number for a count. Choosing another calculation keeps the value when the new calculation returns the same kind of value in the same unit, as when `AVG(duration)` replaces `P95(duration)`. Otherwise, the editor clears the field.
  - The draft changes when the fields form a having that `setHaving` in `draft.ts` accepts. Until then, an existing chip keeps its having.
- **Order.** A clause row with a chip for each order, such as `COUNT, descending`. The builder shows this row only while the query has breakdowns. Orders rank the groups and the limit caps them, and a query without breakdowns has one group. `orderLabel` in `labels.ts` writes the chip's text. A query can have one order for each of its calculations and breakdowns. Once every calculation and breakdown has an order, the row hides the add button. While the query has no orders, the row shows how the server ranks the groups, such as "Groups rank by COUNT, descending". `rankText` in `labels.ts` writes that line. The row ends with the **Limit** field, a number field from 1 to 1,000 that sets the maximum number of groups that the query returns. Emptying the field leaves the draft's limit unchanged. The chip's editor is `OrderEditor`, with two fields:
  - **Sort by** is a select with the calculations and breakdowns that `orderChoices` returns.
  - **Direction** is a toggle between Ascending and Descending. A new order starts as Descending.
  - Choosing a Sort by value for a new order adds the order and its chip. Changing either field of an existing order edits that order in the draft.
- **Nights.** `NightsRow` (`src/explore/NightsRow.tsx`) shows the presets 7, 30, 90, and Custom, and a date range picker with the range's first and last dates.
  - A numbered preset calls `setNights` in `draft.ts` with `{"last": n}`, the most recent n nights. The selected preset comes from the draft. Two dates select Custom, and a link with `{"last": 14}` leaves every preset unselected.
  - `nightDates` in `draft.ts` returns the range's dates. A range of recent nights ends at last night. `ExplorerPage` computes last night with the contract's `lastNightKey`, the same function the server uses when it runs the query.
  - Custom calls `fixedRange` in `draft.ts`, which returns the shown dates as `{"from", "to"}`, each moved inside the imported nights. `ExplorerPage` reads the imported nights from `app.status`.
  - The picker accepts typed dates, and its calendar disables the days outside the imported nights. A range picked in the calendar goes to the draft at once. The picker holds a typed range, and the draft receives it when focus leaves the picker. Each keystroke reports a whole range, so typing month 12 first reports a range that starts in January. That range is longer and could replace the step.
  - For a preset, the picker shows the dates without an error, even when they reach outside the imported nights. For two dates outside the imported nights, the picker shows "The imported nights are Oct 24 – Dec 2, 2026." The range still goes to the draft, and Run runs it.
  - When the draft's step can't cover the new range, `setNights` sets the step to `auto` and returns the step that it replaced. A line under the row then reads, for example, "Step changed to Auto because a 30s step covers at most 7 nights." The line stays until the next edit.
- **Step.** A select with Auto, None (totals only), and each step that `granularitiesFor(dataset, nights)` returns for the draft's dataset and nights, such as Night, Week, and Month for `nights`. Auto sets the granularity to `auto`. None removes the granularity, so the query returns totals only. Choosing an option calls `setStep` in `draft.ts`, which returns the edited draft. While Auto is chosen, a hint beside the select shows the step that `granularityOf` picks and the number of nights in the range, such as "Auto picks Night for 30 nights".

Below 640 px, the builder hides its rows and shows a one-line summary of the draft and an Edit button. `summarizeSpec` in `labels.ts` returns the summary, such as "COUNT of events by type, last 30 nights, auto step". A long summary wraps beside the button. The Edit button shows the rows and changes its label to Done. Pressing Done hides the rows again. A builder that first renders at 640 px or wider keeps showing its rows after the page narrows below 640 px, so an open editor stays anchored to its chip. Running an edited draft opens the page for the new query, where the builder shows the summary again.

### Value fields

`ValueField` (`src/explore/ValueField.tsx`) renders the field for a filter's or a having's value when the value is one number, date, or time.

- For a number, `ValueField` renders a number field. Its label has the display unit, such as "Value (L/min)". The draft holds the number in that unit, and the server converts it to the stored unit.
- For a date, it renders a date field.
- For a time, it renders a field for a date and a time to the second, in the home zone. The field formats both for the browser's locale. The draft holds the time as text with the zone's offset, such as `2026-12-02T02:00:00-05:00`. `toZonedDateTime` and `fromZonedDateTime` in `src/lib/dates.ts` convert between the field's value and a `Temporal.Instant`.

### Clause rows

A query can have several clauses of one kind, such as several calculations. `ClauseRow` (`src/explore/ClauseRow.tsx`) renders a builder row for one kind of clause. The row shows each clause as a chip, followed by an add button.

```
 Calculations │ [COUNT ×] [P95(duration) · s ×]  + Add calculation
              │            ┌──────────────────────┐
              │            │ the clause's editor  │
              │            │ [Remove calculation] │
              │            └──────────────────────┘
```

- The chips are a React Aria `TagGroup`, so they share one tab stop. The arrow keys move between chips.
- A click or Enter on a chip opens a popover under the chip. The popover holds the clause's editor. The add button opens the editor for a new clause. The row's caller passes a function that renders the editor's fields for a clause's index. The index of a new clause is the number of chips, so after the editor adds the clause, the popover stays open on the new chip.
- Delete or Backspace removes the focused chip. A chip's × button and the popover's Remove button remove it too. When the row's only chip is removed, focus moves to the add button.
- When the query has as many clauses as the spec allows, the add button is disabled. A disabled button can't take focus, so on a row at its limit, focus moves to the edited clause's chip when the popover closes.
- When the row's caller passes `canAdd` as false, the row hides the add button. The Order row passes false once every calculation and breakdown has an order. The button stays while a new clause's popover is open, because the popover is anchored to the button. When that popover closes, focus moves to the new clause's chip.
- Below 640 px, the popover is as wide as the page and has a Done button that closes it.
- The row renders its `children` after the add button.

### Clause edits

`draft.ts` has the functions that edit the draft's calculations and breakdowns, and the functions that list an editor's choices.

- `setCalculation(spec, index, next)` replaces the calculation at `index`. When `index` is the number of calculations, it adds `next` after the last one. Each order and having that named the replaced calculation names `next` in the result. `setCalculation` removes a having whose value `next` can't be compared with. For example, it removes a having that compares `MAX(night)` with a date when the calculation becomes `COUNT`.
- `removeCalculation(spec, index)` removes a calculation and the orders and havings that name it. A query needs at least one calculation, so removing the only one leaves a `COUNT`.
- `setBreakdown(spec, index, column)` replaces or adds a breakdown the same way as `setCalculation`. An order that sorted by the replaced breakdown sorts by `column` in the result. `removeBreakdown(spec, index)` removes a breakdown and the order that sorts by it.
- `setCalculation` and `setBreakdown` pass the edited query to `parseSpec` and return its outcome: `parsed` with the new spec, or `rejected` with the issues. For example, `parseSpec` rejects a query that has the same calculation twice.
- `operationChoices`, `columnChoices`, `breakdownChoices`, and `orderChoices` list the choices for the clause at an index. A query can't repeat a calculation, a breakdown, or an order, so each list leaves out the choices that another clause of the query uses. `columnChoices` and `breakdownChoices` return `Column` objects from the registry, so an editor can show each column's unit and description.

## Results

### Running the query

When the page has a spec, it runs the spec through `query.run`. `runOptions(api, spec)` in `src/explore/queries.ts` returns the `useQuery` options for the run:

- The cache key is the spec's [canonical JSON](query.md#canonical-form), so two links to the same query share one result.
- `query.run` is a mutation that records a history row on each call, so the page runs a query only when the reader presses [Run](#draft-and-run) or opens a query that has no cached result. The options set `staleTime` to `Infinity` and turn off `retry`, `refetchOnMount`, `refetchOnWindowFocus`, and `refetchOnReconnect`. `refetchOnMount` is off because TanStack Query marks a result as invalidated when a later run fails. With `refetchOnMount` on, each component that mounts after the failure would run the query again.
- `runOptions` passes the query's `AbortSignal` to `client.query.run.mutate`, so leaving the page while the query runs aborts the request.

`RunState` renders the results area for a run, in the builder view and in the [SQL view](#sql-view):

- Until the first result arrives, it shows "Running the query…".
- When the first run fails, it shows the server's error and a "Try again" button, which runs the query again.
- When a later run fails, it keeps the last result on screen. Above the result, it shows "Couldn't run the query again.", the server's error, and "Try again".
- When the run succeeds, it renders `Results` (see [Results area](#results-area)) and passes the time the run finished as the "Ran" time.

"Try again" is disabled while the query runs, and in the builder view it also loads the "All groups" row again. In the SQL view, the messages say "statement" instead of "query". `RunState` keeps the line breaks of a multi-line server error in both error messages.

For a query with breakdowns, the page loads the "All groups" row with a second query. `allGroupsSpec(spec)` returns the spec without its breakdowns, havings, orders, and step. The page runs that spec through `query.tile`, which doesn't add a history row. The page fills the row with the totals of the result's one group. When that query fails, the page still shows the group rows and adds a line under the table with the error. A query without breakdowns already has one group, so the page skips the second query and leaves out the row.

When the run finishes, the page loads the settings changes (`summary.settingsChanges`) and the notes (`notes.list`) for the result's nights. `trendMarkers` from `src/trends/markers.ts` turns them into [markers](charts.md#markers), the same diamonds and triangles that Trends draws. When either query fails, the charts draw the markers that did load, and a line under the results shows the error.

```mermaid
sequenceDiagram
  participant Page as ExplorerPage
  participant Server
  Page->>Server: query.run(spec)
  Page->>Server: query.tile(allGroupsSpec(spec)), when the spec has breakdowns
  Server-->>Page: groups and series
  Server-->>Page: one group with the totals across all groups
  Page->>Server: summary.settingsChanges and notes.list for the result's nights
  Server-->>Page: settings changes and notes
```

### Chart lines

A [query result](query.md#results) has one series row for each group and bucket. `chartSeries(result, spec, zone)` in `src/explore/chartSeries.ts` pivots the rows into one line per group, in rank order, for each calculation. A result without a series has no chart, so `chartSeries` returns null for it.

- **Groups.** The server ranks the groups by the query's order. If the query doesn't set an order, the server ranks them by its first calculation. `chartSeries` returns a line for every group, and each chart draws the first ten. It also returns the number of charted groups and the total number of groups, so the page can show a caption such as "10 of 12 groups charted".
- **Y axis.** `yAxis` in `src/ui/lineSeries.ts` returns an axis from 0 to a round number at or above the chart's largest value, with one label at the middle, such as 0, 25, and 50. Starting at 0 keeps a small change from filling the chart's height. When a value is below 0, ECharts fits the axis to the values instead. A finding's charts use the same axis.
- **Night, week, and month steps.** The x axis is a category axis with one value per bucket, from the bucket that holds the result's first night through the bucket that holds its last night. The result leaves out a bucket without rows, and `chartSeries` adds it back. A count or sum over zero rows is 0, so COUNT, COUNT_DISTINCT, and SUM lines show 0 in an added bucket. Every other calculation's value is null there, so its line breaks. COUNT, COUNT_DISTINCT, and SUM lines list their added buckets in `filled`, and the tooltip leaves a line out at those buckets. With a breakdown by night, each group has a row on one night only, so a night's tooltip lists only that night's group.
- **Shorter steps.** The x axis is a time axis from noon on the first night to noon after the last night, in the home zone. Each point is a bucket's start time and the calculation's value in that bucket. When the next bucket is missing, `chartSeries` adds a null point one step later, so the line breaks across the empty buckets.
- **Times.** `chartSeries` returns `{ kind: "time" }` for a calculation that returns a time or a date, such as `MAX(ts)`. Only the table shows its values.

`groupLabel` in `src/explore/labels.ts` builds a group's label by joining its breakdown values with ` · `. `valueLabel` in `src/lib/valueLabels.ts` returns the name of a value from a fixed-value column, such as "Obstructive apnea" for the event type `obstructive_apnea` and "Recording files" for the session source `derived`. A value that has no name appears unchanged. An empty value appears as "(empty)". A query without breakdowns has one group, labeled "All rows". `formatCell` in `src/lib/format.ts` writes every other value: a number rounded to its unit's decimals, a date such as "Dec 1", and an instant in the home zone, such as "Dec 2, 5:14 AM EST".

### Charts

`ChartPanel` (`src/explore/ChartPanel.tsx`) draws the pivoted result:

1. A legend lists each charted group next to a swatch in the color of the group's line. When the charts mark settings changes or notes, the legend ends with "◆ settings change ▲ note".
2. `ChartPanel` draws a heading and a [`Chart`](charts.md) for each calculation. Each chart draws a marker for each settings change and note. With a night, week, or month step, the marker goes on the bucket that contains its night. With a shorter step, it goes on the first bucket in its night that has data (see [Markers](charts.md#markers)). The heading shows the calculation, such as `COUNT`, followed by muted text. For a count, the muted text says what it counts per bucket, such as "events per week". For any other calculation, it shows the unit.
3. For a calculation that returns a time or a date, `ChartPanel` shows a line of text in place of the chart: "MAX(ts) is a time, so it isn’t charted. Its values are in the table."
4. For a query with breakdowns, a caption says how many groups are charted, such as "10 of 12 groups charted".

A group is active while the pointer is over its row in the results table or the row has keyboard focus. `Results` stores the active group's rank in state and passes it to `ChartPanel`. Each chart emphasizes the active group's line and fades the others. When the active group isn't one of the charted groups, each chart adds that group's line as a dashed line, in the color that `lineColor` returns for the group. Tab moves focus into the table, and the arrow keys move focus between rows.

`lineColor` in `src/explore/colors.ts` picks each group's color. When the only breakdown is `type`, each line uses its event type's color (`--color-event-*`), so an event type has the same color here as everywhere else in the app. Four series colors are the same as the four event colors, so arousals and other event types without an `--color-event-*` token use one of the six series colors that no event type uses, picked by rank. With any other breakdown, the group ranked first uses `--color-series-1`, the second uses `--color-series-2`, and so on. `Swatch` (`src/explore/Swatch.tsx`) draws the legend's line in the same color through a CSS class, because the page's Content-Security-Policy blocks inline styles.

`Chart` dashes the second line series. `ChartPanel` passes a solid `lineStyle` to every charted group's line, so those lines differ only in color. A line needs two points, so ECharts draws nothing for a point whose neighbors both have no value. `lonePoints` in `chartSeries.ts` finds those points, and `ChartPanel` draws each one as a dot.

### Results area

`Results` (`src/explore/Results.tsx`) takes the spec, its result, the time the query ran, and the "All groups" totals as props, and renders the results area from top to bottom:

1. A header line with the step, the nights, and their count, such as "Results · Week · Sep 4 – Dec 2, 2026 · 90 nights". On the right, the line says when the query ran and how many series rows it returned, such as "Ran Dec 2 at 9:14 PM EST · 44 rows". Without a step, the line shows "Totals only" on the left and the number of groups on the right.
2. The [charts](#charts), when the result has a series.
3. A "Truncated." banner when the server truncated the result. When the result has as many groups as the query's limit, the banner says that the table and charts show only that many groups. Otherwise the series had more than 10,000 rows, and the banner says that the charts are missing points for the groups at the bottom of the table.
4. The table, with one row per group. Each breakdown has a column, and each calculation has a column with its unit in the header, such as "P95(duration) · s". `shownColumns` in `labels.ts` gives a mean of whole numbers, such as AVG of an event count, one decimal, so 2.6 doesn't show as 3. The row of each charted group starts with a swatch of its line's color. The charts point screen readers to the table with `aria-describedby`.
5. An "All groups" row under the table, with each calculation computed over every group together. `Results` leaves the row out when its `allGroups` prop is null.

`ResultsSection` renders the header line, an "Outdated." banner, the charts, the "Truncated." banner, and the table, in that order. `Results` and [`SqlResults`](#sql-results) both render inside it, so the two results areas have the same layout. Both pass null for the "Outdated." banner, because each shows the result of a query or statement that just ran. [`SnapshotResults`](notes.md#snapshot) passes a message when its snapshot is outdated.

The table is `ResultTable` (`src/ui/ResultTable.tsx`). It takes rows of values and a list of columns, each with a label, a kind, and a unit. It writes each value with `formatCell` and aligns numbers right, except in the first column, which names the row. It shows the first 200 rows, and a "Show 200 more" button under it shows the next 200. A row with an `href` opens that path on a click or on Enter. `ResultTable` takes only columns and rows, so other pages that show query rows can use it. `ResultTable` calls the optional `onRowActiveChange` with a row's ID when the pointer enters or leaves the row, and when the row gains or loses focus. With the optional `selection`, a click, Enter, or Space on a row selects the row and passes its ID to `selection.onSelect`. The row whose ID is `selection.selectedId` shows as selected.

`ResultTable` draws a bar before the number in each body cell of a column that has the optional `barMax`. The bar's length is the value's share of `barMax`. Every bar in a column starts at the same place and uses the same scale, so a reader can compare the bars. `ResultTable` omits the bar for a null or negative value. It also omits the bars in the footer row, because the footer's total is larger than any group's value. It hides the bars from screen readers, which read each number from the cell's text. The explorer's tables leave `barMax` unset, and the table of a [finding's snapshot](notes.md#snapshot) sets it.

### SQL results

`SqlResults` (`src/explore/SqlResults.tsx`) renders the [result of a SQL statement](query.md#raw-sql). It takes the result and the time when the statement ran, and renders these parts from top to bottom:

1. A header line that says when the statement ran and how many rows it returned.
2. One line chart for each number column, when the result can be charted.
3. A "Truncated." banner when the statement returned more than 10,000 rows.
4. The table, in `ResultTable`, with one row per result row and no "All groups" row.

A SQL result has columns and rows, with no groups, steps, or units. `tableChart(columns, rows)` decides what to chart, and `TableCharts` draws what `tableChart` returns. `tableChart` reads only the table's columns and rows, so other pages can chart a table the same way:

- **x axis.** The x column is the first `timestamptz`, `timestamp`, or `date` column, and the [axis](charts.md#time-axes) runs from the first row's x value to the last row's. `tableChart` returns an `instant` axis for a `timestamptz` column, a `wall` axis for a `timestamp` column, and a `date` axis for a `date` column. An `instant` axis shows each time in the home zone. A `timestamp` has no zone, so a `wall` axis shows each time as written. On a `date` axis, every day has the same width, including a day that has no row, and the line runs across that day.
- **Lines.** `TableCharts` draws each of the first ten number columns as one line in its own chart. Each chart has its own y axis because the columns can differ in scale, such as a count beside a leak rate. A null, NaN, or infinite value breaks the line. `TableCharts` marks the settings changes and notes that its caller passes. The SQL view passes an empty list.
- **Rows.** `tableChart` drops a row whose x value is null and sorts the rest by x, because a statement without `ORDER BY` returns its rows in any order.
- **No chart.** When the result has any of the following, `tableChart` returns null and `SqlResults` renders only the table:
  - no time column or no number column;
  - fewer than two rows with an x value;
  - two rows with the same x value, as in a result with one row per night and event type. A line through those rows would join values that belong to different series.

The charts ignore clicks and keys, because each point is a single row that the table already shows. The charts point screen readers to the table with `aria-describedby`.

`formatCell` rounds each number in a builder result to the decimals of the number's unit. A SQL result's numbers are in [stored units](data-model.md#units), and the result doesn't include the units. `sqlColumns(result)` sets each number column's decimals to the most that any of its finite values needs, up to three. The table and the chart tooltips round the column's values to that many decimals.

`formatCell` writes a `timestamp` value as a date and time without a zone abbreviation ("Dec 2, 5:14 AM"), and a `time` value as a time of day ("5:14 AM").

`ResultTable` picks one format for each column's dates and times, so the column's cells line up. `timeFormat(cells, zone)` reads the column's value in the footer and in every row that the table receives, including the rows that "Show more" hasn't shown yet. In the Rows tab, the table receives only the rows that it shows. When "Show all N rows" lists the rest, a column can start to show seconds or the year.

- **Seconds.** When a time in the column has a second other than 0, every time in the column shows its seconds ("Dec 2, 5:14:00 AM EST"). The table leaves out fractions of a second.
- **Year.** When the column's dates fall in more than one calendar year, every date shows its year ("Dec 2, 2026, 5:14 AM EST"). `timeFormat` reads an instant's year in the home zone.

### Selection

A click on a chart point or a results row selects a group, and the Rows tab lists the group's rows. `ExplorerPage` holds the selection in React state, so the URL doesn't change.

```mermaid
flowchart LR
  chart["click on a chart"] -->|"pickPoint: bucket and nearest line"| select["selection: group and bucket"]
  row["click, Enter, or Space on a table row"] -->|"group, every bucket"| select
  select --> tab["Rows tab shown"]
  select --> open["below 1024 px, the drawer or sheet opens"]
  select --> mark["charts mark the bucket, and the table marks the row"]
```

- A chart click selects the bucket under the pointer and the group of the line nearest to it (see [Charts](charts.md)). Each chart marks the bucket with a band in the selected-row color behind the lines and a ring on the group's line.
- A row click selects the group across every bucket in the result's nights. The table marks the selected group's row.
- On the focused chart, the arrow keys move a pending selection that only that chart draws. Enter makes it the selection, as a click does. See [Chart keys](#chart-keys).
- Selecting switches the side panel to the Rows tab and, below 1024 px, opens the drawer or the sheet.
- A new query clears the selection, because the `/explore` and `/s/$code` routes render `ExplorerPage` with the spec's canonical JSON as its React key.

`Selection` in `src/explore/selection.ts` holds the group and the bucket. The bucket is a date for a night, week, or month step, and an instant for a shorter step.

### Chart keys

Each explorer chart is in the tab order, so a keyboard user can select one bucket of one group:

| Key | What it does |
|---|---|
| Left, Right | Moves one bucket earlier or later, and stops at the first and last bucket |
| Up, Down | Moves to the previous or next charted group, and stops at the first and last |
| Enter | Selects the bucket and group, the same as a click |

The arrow keys move a pending selection. The focused chart marks it with the same band and ring that it uses for a clicked bucket. Enter passes the pending selection to `ExplorerPage`, which shows the Rows tab and, below 1024 px, opens the drawer or sheet. When the chart loses focus, it drops the pending selection and marks the selected bucket again.

At the right end of its heading line, each chart shows the selected bucket and group as text, such as "Selected: Sep 7 – 13 · Central apnea", and the focused chart shows the pending selection there instead. Because the arrow keys don't open the chart's tooltip, a keyboard user reads the bucket and group from this text. The text has `aria-live="polite"`, so a screen reader announces each move after it finishes what it's reading.

`chartKey` in `src/explore/chartKeys.ts` decides what a key does. It returns one of three actions:

- `move`, with the next pending selection
- `select`, for Enter
- `ignore`, for any other key, which the browser handles

Without a selected bucket on the chart, the first arrow key moves the pending selection to the first bucket. `axisBuckets` lists the buckets that Left and Right move through. On a night, week, or month axis, Left and Right move through every bucket. On an axis with a shorter step, they move through each time where a charted line has a value. These are the same points that a click can select.

### Rows panel

The Rows tab lists the dataset rows behind the selection. Before anything is selected, it shows the "Select a chart point or a group" empty state.

```mermaid
sequenceDiagram
  participant Panel as RowsPanel
  participant Cache as query.run cache
  participant Server
  Panel->>Cache: read the result of spec
  Panel->>Server: query.rows(spec at the result's nights and step, group's breakdowns, bucket)
  Server-->>Panel: columns, up to 100 rows, truncated
```

`RowsPanel` (`src/explore/RowsPanel.tsx`) reads the run's result from the TanStack Query cache, which `RunResults` filled. `rowsSelection` in `src/explore/rows.ts` builds the `query.rows` input. It replaces the spec's nights with the result's first and last night, and `auto` with the result's step, because `{"last": n}` and `auto` can pick other nights or another step later. For a selected table row, `rowsSelection` leaves out the bucket, so the server lists the group's rows across every night. While the rows load, the panel shows "Loading rows…". When they fail, it shows the server's error.

`Rows` (`src/explore/Rows.tsx`) renders the rows in a `ResultTable`:

- The heading shows the bucket in the chart tooltip's format, or the result's nights when the selection's bucket is null. The line under it shows the group and the row count.
- `rowColumns` orders the columns: Night, Time, the columns that the query breaks down by, calculates, and filters on, then the rest in the dataset's order. It leaves out a breakdown column that has the same value in every row, because the heading already shows the selected group. The Time column shows the time alone, such as `3:15:30 AM EST`, because the Night column has the date.
- The table lists the first 20 rows, and a "Show all N rows" button lists the rest. The server returns up to 100 rows. When it leaves rows out, the count reads "first 100 rows", and a line under the table suggests narrowing the filters or the nights.
- Each row links to the waveform viewer through `rowLink`, which calls `waveformLink` from `@airway/contract/api/waveform`. The link covers 5 minutes centered on the row's `ts`. A row of the `nights` dataset has a null `ts`, so its link covers the night from noon to noon in the home zone.

A new selection remounts `RowsPanel`, which lists the first 20 rows again.

### History panel

The History tab lists the queries that people and agents ran, newest first. Each `query.run` or `sql.run` call records one run.

`HistoryPanel` (`src/explore/HistoryPanel.tsx`) loads the runs through `history.list`, 20 at a time, with TanStack Query's `useInfiniteQuery`. `historyOptions` in `src/explore/queries.ts` returns the options for `useInfiniteQuery`. The "Older runs" button loads the next page by passing the last page's `before` value. On the last page, the server returns a null `before`, and `HistoryPanel` hides the button. `runOptions` invalidates the history when `query.run` returns, and `sqlRunOptions` invalidates it when `sql.run` returns. The list then loads again and shows the new run.

`History` (`src/explore/History.tsx`) renders the runs in a `GridList`. Each entry shows:

- who ran it, as `authorLabel` from `@airway/contract/author` writes it, such as "Sam" or "Agent for Sam"
- when it ran, in the home zone, such as "Dec 2, 9:14 PM EST"
- whether it came from the builder or SQL
- a one-line summary. For a builder query, `summarizeSpec` in `labels.ts` writes a line such as "COUNT of events by type where duration ≥ 10 s, last 90 nights, by week". The line has these parts, in order:
  - the calculations and the dataset
  - the breakdowns, after "by"
  - the filters, after "where". `filterLabel` writes each number in the column's display unit, such as "leak > 24 L/min", and each fixed value by its name, such as "type = Hypopnea". The filters join with "and", or with "or" when the query combines them with OR.
  - the havings, after "having", joined with "and". `havingLabel` writes each one, such as "COUNT > 5".
  - the nights, such as "last 90 nights" or "Dec 20, 2026 – Jan 2, 2027"
  - the step, written "by week" or "by 5 minutes" for a named step and "auto step" for `auto`. Without a step, the line ends with the nights.

  For a SQL query, the summary is the statement's first line.
- the row count, the short link, and "truncated" when the server truncated the result

Selecting an entry, with a click or with Enter, opens its short link at `/s/<code>`.

## SQL view

`SqlView` (`src/explore/SqlView.tsx`) renders the SQL view on `/explore/sql` and on a short link that stores a SQL statement. It runs one statement through [`sql.run`](query.md#raw-sql) and shows the result in [`SqlResults`](#sql-results).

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

- The editor is a text area in a monospace font. The text under it says that SQL returns values in [stored units](data-model.md#units).
- The only link to a SQL statement is its short link, which `sql.run` returns after the server stores the statement. The link's statement is the statement that the `/s/$code` link stores. On `/explore/sql`, the results area shows the "No results yet" empty state.
- `sqlRunOptions` in `src/explore/queries.ts` returns the `useQuery` options that run the link's statement. The cache key is the statement's text. Like `runOptions`, it sets `staleTime: Infinity` and turns off refetching and retries, so only Run repeats a statement. Opening the link runs the statement once and adds one history row. Back, Forward, and opening a History entry reuse the cached result.
- Run, or Shift+Enter in the text area, runs the draft. Run is disabled while the draft is blank.
  - With an edited draft, or on `/explore/sql`, Run calls `sql.run` and then opens the short link that it returns. The new page reads the result from the cache, so the statement runs once. From the start of the run until the new page opens, the Run button reads "Running…" and is disabled. Until the new page opens, the text area is also read-only, because opening the link replaces the draft. A run that ends after the user leaves the page doesn't open its link.
  - When that run fails, the URL and the draft stay as they are, and the view shows the server's error beside Run until the next Run or edit. The server records a history row only when the run succeeds.
  - With an unchanged draft, Run runs the statement again and keeps the old result on screen until the new one arrives.
- While the draft differs from the link's statement, the view shows "Edited, not run yet" beside Run and draws the result at half opacity. The comparison ignores white space at the draft's ends.
- "Copy short link" copies the short link that `sql.run` returned, and [`CopyMessage`](#sharing) shows the message from [`useCopyLink`](web.md#components) beside the button. The button is disabled:
  - while the draft is edited;
  - while the statement runs;
  - while the results area has no result, such as after the statement's first run fails;
  - on `/explore/sql`.
- [`RunState`](#running-the-query) shows the statement's progress and errors in the results area, as it does for a query.
- The side panel shows the [query history](#history-panel) under a "History" heading.

## URL state

`/explore` reads its query from the `q` search param. `q` is the query's [canonical JSON](query.md#canonical-form), percent-encoded, as `toExploreUrl` writes it.

```mermaid
flowchart TD
  url["/explore?q=text"] --> parse["parseSearch keeps q as text"]
  parse --> read["readExploreQuery(q)"]
  read -->|no q| fresh["the page with a new query"]
  read -->|valid spec| canonical{"q is the spec's canonical JSON?"}
  canonical -->|no| redirect["redirect, replacing the history entry, to the canonical q"]
  canonical -->|yes| page["the page with that spec"]
  read -->|unreadable| panel["the unreadable-link panel"]
```

TanStack Router's default parser would turn a JSON `q` into an object, and its default writer would quote JSON text a second time. `parseSearch` and `stringifySearch` in `src/explore/search.ts` keep `q` as text both ways. Because `q` stays text, the unreadable-link panel can show the query text from the link. For a spec, the page writes the same URL that `toExploreUrl(spec)` returns, so a link that the server builds opens unchanged. The router's default parser and writer handle every other param, such as Trends' `?events=`.

`readExploreQuery(q)` wraps `parseExploreQuery` and returns one of three kinds:

| Kind | When | Holds |
|---|---|---|
| `new` | There's no `q` | Nothing |
| `spec` | `q` is a valid spec | The spec |
| `unreadable` | `q` isn't JSON or isn't a valid spec | The raw text and the issues |

The `/explore` route's `beforeLoad` reads `q` and puts the result in the route's context. When `q` is a valid spec in another form, such as with its keys in another order, `beforeLoad` redirects to the canonical `q` and replaces the history entry, so the Back button skips the old URL.

When `q` can't be read, `UnreadableQuery` (`src/explore/UnreadableQuery.tsx`) renders a panel under the page's `<h1>`. The panel shows:

- each issue, with its path
- the query text from the link
- a "Start a new query" link to `/explore`
- a "Copy query text" button, which copies the query text with `useCopyLink` and shows "Query text copied" beside it

The panel has `role="alert"`, so a screen reader announces it.

## Links

A query has two links, both made from its [canonical form](query.md#canonical-form).

| Link | Form | Made by |
|---|---|---|
| Full | `/explore?q=<canonical JSON>`, percent-encoded | `toExploreUrl(spec)` in `@airway/contract/query/link` |
| Short | `/s/<code>` | `shortCode(target)` in `@airway/contract/query/short-code` |

The full link contains the whole query. A person or an agent can read and edit it. The page parses the query from the link without a database lookup. A full link is capped at 4,000 characters of path and query. Node rejects a request whose headers, request line included, exceed 16 KB in total. The 4,000-character cap reserves the rest of that 16 KB for cookies and the identity proxy's headers. When a spec's link would be longer than the cap, `toExploreUrl` returns `too_long`, and the short link is the link to share.

`parseExploreQuery(q)` reads a link's decoded `q`. When the text isn't JSON or isn't a valid spec, `parseExploreQuery` returns `unreadable` with the raw text and the issues, so the page can show the text of the bad link.

### Sharing

The "Link" menu button (`src/explore/LinkMenu.tsx`) in the action row copies the links of the query that ran. `ExplorerPage` reads both links from the cached `query.run` result that the results area shows. `query.run` returns each link as an absolute URL that starts with the server's public URL.

- "Copy link" copies the full link. For a query over the 4,000-character cap, `query.run` returns a null full link, and the menu leaves the item out.
- "Copy short link" copies the short link.
- After a copy, `CopyMessage` shows the message from [`useCopyLink`](web.md#components), such as "Link copied", beside the button. Below 640 px, the message is on its own line under the action row's buttons.
- The button is disabled while the draft has edits that haven't run, while the query runs, and while the results area has no result. The results area has no result before any query has run and after a query's first run fails.

### Opening a short link

The `/s/$code` route's loader calls `links.resolve` with the code, and `SharedQueryPage` (`src/explore/SharedQueryPage.tsx`) renders what the code stores:

```mermaid
flowchart TD
  url["/s/code"] --> resolve["links.resolve(code)"]
  resolve -->|builder query| page["ExplorerPage runs the query, and the URL stays /s/code"]
  resolve -->|SQL statement| sql["SqlView runs the statement, and the URL stays /s/code"]
  resolve -->|"400 or 404"| missing["the not-found page"]
```

- For a builder query, the explorer page opens with the stored spec and runs it through `query.run`, as it does for a full link. The run adds one row to the history.
- For a SQL statement, the [SQL view](#sql-view) opens with the stored statement and runs it through `sql.run`. The run adds one row to the history.
- The server returns 400 for a code that isn't a valid short code and 404 for a code that it doesn't store. For either status, the loader throws `notFound()`, and the router shows its not-found page.

## Short codes

A short code is ten characters of lower-case Crockford base32 (no `i`, `l`, `o`, or `u`), taken from the SHA-256 of its target. A target is a builder spec or a SQL statement.

- `shortCode` always returns the same code for the same query, because it hashes the canonical JSON.
- The hash covers the target's kind, so a spec and a SQL text never share a code.
- A SQL statement is hashed as written, apart from white space at its ends. `sql.run` and `run_sql` turn CRLF line endings into LF before the statement is hashed, so its code is the same for either line ending.

Ten characters are 50 bits. airway supports a single patient, so it stores few enough links that a collision is unlikely. `code` is the primary key of `notes.short_links`, so inserting a code that's already stored fails.
