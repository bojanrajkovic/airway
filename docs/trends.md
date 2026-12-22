# Trends

This page covers airway's trends page and the summary procedures that supply its figures.

The trends route loads the page's data and renders `TrendsView`, which takes that data as props. The line tiles take the `RangeSummary` that `summary.range` returns, and the event heatmap takes the result of a builder query.

## The trends route

The trends page's path is `/trends/$step/$from/$to`, the path that the contract's `trendsLink` builds. For example, `/trends/week/2030-01-01/2030-01-31` shows January 2030 by week. `parseTrendsParams` in `packages/web/src/trends/params.ts` parses the three params with the contract's `SummaryRange` schema, so the page accepts the same ranges that `summary.range` does. The page shows the not-found panel when:

- the step isn't `night`, `week`, or `month`
- a date isn't an ISO calendar date
- `from` is after `to`
- the range covers more than 3,660 nights

`/trends` redirects to the range that `defaultRange(last)` returns, a weekly range over the 90 nights that end on `last`, the last imported night. The router reads `last` from `nights` in the router's context. Before the first import, `nights` is null, and `/trends` shows "No nights yet".

## The trends page

`TrendsView` in `packages/web/src/trends/TrendsView.tsx` renders the page from top to bottom:

1. The [Last night card](#the-last-night-card).
2. A toolbar with the step toggle on the left, and the range caption and the marker legend on the right. On a phone, the caption and legend appear under the toggle.
3. A grid of six therapy tiles: Usage, AHI, Leak P95, Pressure P95, Sessions per night, and Longest unbroken stretch. The grid has 1 column on a phone, 2 from 640 px, and 3 from 1024 px. `THERAPY_TILES` in `src/trends/tiles.ts` lists the tiles in this order.
4. The event heatmap, across the page's full width.

`TrendsView` takes its data as props:

- the `LastNightSummary` from `summary.lastNight`
- the `RangeSummary` for the range
- the settings changes and notes in the range
- the heatmap's query result
- the imported nights
- the event type picked in the heatmap, and a callback that runs when the user picks another

### Loading

`trendsQueries(trpc, range, events)` in `src/trends/queries.ts` returns the options of the six queries that supply those props:

| Query | Procedure | Input |
| --- | --- | --- |
| `lastNight` | `summary.lastNight` | nothing |
| `summary` | `summary.range` | the page's range and step |
| `nights` | `summary.range` | the heatmap's nights at the `night` step |
| `settingsChanges` | `summary.settingsChanges` | the page's range |
| `notes` | `notes.list` | the page's range |
| `heatmap` | `query.tile` | `heatmapSpec(events, heatmapRange(range))` |

The imported nights are the buckets of `nights` that have a summarized night. On a `night`-step page of 365 nights or fewer, `nights` and `summary` share one cache entry, so the page makes one call for both.

The route's loader starts the six queries together, and the API client sends them in one request ([Web](web.md#api-client)). The page appears when all six have returned. If one fails, the route shows the error panel.

`TrendsPage` in `src/trends/TrendsPage.tsx` reads the same six queries from the cache and renders `TrendsView`. Each result is fresh for one minute. When the window regains focus, the page fetches the results that are over a minute old. If such a fetch fails, the page keeps the data it has.

Picking another event type sets the `?events=` param. The loader then fetches the heatmap for that type. It fetches the other five results only if they are over a minute old.

### Step toggle

The toggle has three links: Day, Week, and Month. "Day" is the toggle's label for the `night` step. Each link opens the same range at its step, such as `/trends/night/2026-09-03/2026-12-01?events=all`, and keeps the `?events=` param. The step is part of the URL, so a reload or a middle-click opens the same view. The link for the current step has `aria-current="page"` and is bold and underlined.

### Range caption

`rangeLabel(range, buckets)` in `src/lib/format.ts` returns the caption, which shows the first and last night and then the number of buckets, such as `Sep 3 – Dec 1, 2026 · 14 weeks`. For a range across two years, the caption includes both years, such as `Dec 1, 2026 – Jan 31, 2027 · 10 weeks`. For a range of one night, it shows one date. The count is the number of buckets in the summary, so a weekly range includes each week that overlaps it.

### Markers

`trendMarkers(changes, notes)` in `src/trends/markers.ts` turns settings changes and notes into chart markers, and every tile draws them on its night axis ([Charts](charts.md#markers)):

| Source | Shape | Night | Label |
|---|---|---|---|
| `SettingChange` | Diamond | The night of the change | The setting with its old and new values, such as `EPR 3 → 2`. A missing value shows as an en dash |
| Note | Triangle | The note's `firstNight` | The note's first line, cut to 60 characters |

The legend in the toolbar draws both shapes with `MarkerShape` and labels them with `MARKER_LABELS`.

### Links to the explorer

Each therapy tile links to the explorer. `tileSpec(column, range)` in `src/trends/tiles.ts` returns the link's builder spec. The spec calculates the mean of the tile's metric over the `nights` dataset, by night, across the page's range. Each bucket contains one night, so the mean equals that night's value. `Tile` renders a TanStack Router `Link` to `/explore` with the spec's canonical JSON as `q`. Following the link opens the explorer in the app that the browser already loaded.

## Tiles

A tile is one small chart on the trends page. `Tile` in `packages/web/src/trends/Tile.tsx` renders a tile as one link that opens the tile's `spec` in the explorer. The link has a visible focus ring. The top row shows the title, the combining-rule label, and the latest bucket's value with its unit. The chart is below the top row.

```mermaid
flowchart LR
  S[RangeSummary] --> V[bucketValues: one value per bucket]
  S --> A[nightAxis: one category per bucket]
  M[nights metric] --> U[nightsUnit]
  V --> T[Tile]
  A --> T
  U --> T
```

Two components draw tiles:

| Component | Tiles | Lines |
|---|---|---|
| `LineTile` | Usage, AHI, sessions, longest unbroken stretch | One line for the metric |
| `PercentileTile` | Leak P95, pressure P95 | The machine's value, plus a dashed line at the week and month steps |

Each takes a metric of the `nights` registry, the `RangeSummary`, the tile's `spec`, and the `markers` to draw on the night axis. The metric's unit and rounding come from the registry. For a machine signal, `nightsUnit` converts the column's unit with `displayUnit`, which the server also uses. Usage and other values in minutes show as hours and minutes, such as `7h 12m`, and the chart plots them in hours. The tile writes a count, such as sessions, without a unit, because the tile's title says what the count measures. It writes a night's count as a whole number, and the mean of a count over a week or month with one decimal.

### Series

`src/trends/series.ts` maps a summary's buckets to the chart. `summary.range` returns a bucket for every step in the range, so the web app uses the buckets as they arrive. `nightAxis` returns one axis category per bucket, taken from the bucket's `start`. `bucketValues` returns one value per bucket, and null for a bucket without summarized nights. Each line sets `connectNulls: false`, so the line breaks at an empty bucket instead of dropping to 0.

### Combining-rule labels

At the week and month steps, the top row shows a label after the title that says how a bucket combines its nights, such as "AHI · events ÷ hours". At the night step, the top row shows only the title. The labels come from `COMBINE_LABELS`, a `Record` keyed by `Combine`, so adding a `Combine` member without a label is a compile error.

| `combine` | Label |
|---|---|
| `rate` | events ÷ hours |
| `median` | median of nightly |
| `max` | highest night |
| `mean` | mean per night |

### Percentile lines

At the night step, a percentile tile draws the machine's nightly P95. At the week and month steps, the solid line plots each bucket's value, which `summary.range` computes as the median of the nightly P95s. A dashed line plots the P95 that airway recomputes from each bucket's 2 s samples (`samplePercentiles`). The top row shows both latest values, the recomputed one in the dashed line's color. A legend under the chart labels the lines "machine" and "recomputed from 2 s samples".

A tile's y axis starts at 0 unless the caller sets `fitAxis`. The pressure tile sets it, because pressure changes by a few tenths around 10 cmH₂O, and an axis from 0 would draw those changes as a flat line. The pressure tile's axis covers only the values in the range.

### Accessible name

A tile link's accessible name is its visible text followed by sentences from `tileDescription`, such as "AHI by week, Sep 2 to Sep 29. Latest 2.4. Low 2.1, high 3.4. 1 note, 2 settings changes." The last sentence counts the tile's note and settings-change markers, because the chart draws them on a canvas that screen readers can't read. The count sentence lists only kinds with at least one marker, and `tileDescription` omits it when the tile has no markers. The sentences are in a visually hidden span. The chart and the legend are hidden from screen readers, because the sentences describe them.

### Event heatmap

`HeatmapTile` in `packages/web/src/trends/HeatmapTile.tsx` draws events by hour of night. Each row is a night and each column is an hour in the home time zone. A cell's color shows how many events the machine scored in that hour. Counts of 4 or more share the top color. Each night's row is at least 4 px tall. When the window is taller than the page, `useFillHeight` makes the heatmap taller, so the page ends at the bottom of the window.

```mermaid
flowchart LR
  P["?events= in the URL"] --> T[TrendsSearch]
  R[the page's range] --> N["heatmapRange(range)"]
  T --> S["heatmapSpec(events, nights)"]
  N --> S
  S --> Q[query.tile]
  Q --> C["heatmapCells(result, importedNights)"]
  I[imported nights] --> C
  C --> H[HeatmapTile]
  S -->|"the chart's link to /explore"| H
```

`heatmapSpec(events, range)` in `@airway/contract/query/heatmap` returns the builder spec that the tile runs and links to. It counts rows of the `events` dataset with a `night` step and a breakdown by `hour_of_night`, so each night is a bucket and each hour is a group. The spec always filters on `source = resmed`, so the tile counts the events that the machine scored and leaves out the candidates that airway scores. `events` is `all` or one AHI event type. `all` counts obstructive, central, and unclassified apneas, plus hypopneas.

The heatmap has one row per night at every step. The builder returns at most 10,000 series rows to the web app, and a night has up to 24 of them, so the result covers about 400 nights. So `heatmapRange(range)` in `src/trends/heatmap.ts` returns the nights that the heatmap covers: the page's range, or the latest 365 nights of a longer range. When the heatmap covers fewer nights than the page, the tile's top row shows the number of nights, as in "count per hour · latest 365 nights".

The tile takes five props:

- the page's range
- the spec's result
- the imported nights in the range
- the picked event type
- a callback that runs when the user picks a type

`heatmapCells` in `src/trends/heatmap.ts` builds the grid:

- The grid has a row for every night in the result's range.
- The builder's result leaves out nights with no events, so `heatmapCells` sets every hour of a missing imported night to 0. `heatmapCells` skips nights that weren't imported, and the chart leaves their rows blank.
- The columns run from 21:00 to 08:00, across midnight. When the range has events outside those hours, the columns widen to include them. A night runs from noon to noon, so the widest grid runs from 12:00 to 11:00.
- Each cell is `[hour, night, count, bucket]`. `bucket` is the count capped at 4. The chart's visual map colors each cell by `bucket`, and the tooltip shows `count`.

The heatmap starts a new section under the line tiles, so the rule above it is solid. The chart labels about four nights on the y axis and every third hour on the x axis. On a phone, the picker wraps to its own line under the title.

The top row shows the title and the event-type picker, a React Aria `Select` with "All AHI events" and the four AHI types. The heatmap and the line tiles render their top rows with `TileHead`. A link can't contain a control, so the picker is outside the tile's link. Only the chart is a link. It's a router `Link` that opens `heatmapSpec(events, result.nights)` in the explorer.

The color ramp uses the picked type's `--heatmap-*` tokens. "All AHI events" uses violet, which is separate from every event type's color. A legend under the chart shows the ramp from 0 to "4+ events per hour" and a dotted box labeled "no data".

The link's accessible name is a sentence from `heatmapDescription`, such as "All AHI events per hour of night, one row per night, Sep 7 to Dec 1. The peak hour is 3:00 AM. Nights with no data are blank." The peak hour is the hour with the most events over the range.

The trends route stores the picked type in its `?events=` search param, such as `/trends/week/2030-01-01/2030-03-31?events=hypopnea`. `TrendsSearch` in `src/trends/params.ts` parses it. A missing or unknown value means all AHI events.

### Rendering on scroll

The page has a dozen tiles, and most start below the fold on a phone. Each tile wraps its chart in `WhenVisible` ([Web](web.md#components)). `WhenVisible` reserves the chart's height and creates the ECharts instance when the tile first comes within 200 px of the viewport.

## How nights combine

Each point on the trends page covers a night, a week, or a month, and `summarize_nights` returns the same figures to agents. A week or month combines its nights the way OSCAR combines a date range. The registry sets `combine` on every nights column, and `combine` names the way a week or month combines that column. Callers read `combine` from the registry, so they all summarize a column the same way. The column type requires `combine`, so a nights column that omits `combine` fails to compile.

| Columns | `combine` | A week's value |
|---|---|---|
| Per-hour indexes: `ahi`, `hi`, `ai`, `oai`, `cai`, `uai`, `rin` | `rate` | The nightly values averaged with each night weighted by its usage hours |
| The machine's percentiles, such as `leak_p95` | `median` | The median of the nightly values, which is the value on a typical night. With an even number of nights, it's the mean of the two middle values |
| The machine's maxima, such as `leak_max` | `max` | The highest nightly value |
| Durations and counts, such as `usage` and `obstructive_apneas` | `mean` | The mean per used night, on the same scale as one night |

Weighting an index by usage gives the week's total events over its total hours. A plain average would count a two-hour night the same as a nine-hour one. The weighting uses the machine's own nightly scores, so a week with one used night shows exactly that night's index.

A week's median leak P95 answers "how high did leak get on a typical night?" The P95 of every sample in the week is a separate figure. airway computes it only for leak and mask pressure, as the last paragraph of this section describes.

A column's figure leaves out nights with no value for that column.

A week or month combines only the nights that have a row in the `nights` table. A night gets that row once its detail files are imported. Each bucket reports three counts, so a reader can spot a half-empty week:

| Count | Number of the bucket's nights that |
|---|---|
| `nights` | fall in the range |
| `usedNights` | have STR.edf usage above zero |
| `summarizedNights` | have a row in the `nights` table, and so contribute to the bucket's values |

STR.edf records usage for nights whose detail files were never imported, so `usedNights` can be higher than `summarizedNights`. Every metric in a bucket with no summarized nights is null.

Week and month buckets also include leak and mask-pressure percentiles that airway recomputes from the 2 s samples. The trends page draws them as a dashed line beside the machine's percentiles. Ingest stores them for every whole week and month. When the range starts or ends partway through a week or month, the summary computes that bucket's percentiles from the samples of its nights in the range, so the dashed line covers the same nights as the bucket's other figures.

## Summary procedures

`@airway/contract/api/summary` defines what each procedure takes and returns.

| Procedure | Takes | Returns |
|---|---|---|
| `summary.range` | `SummaryRange`: `{from, to, step}`, at most 3,660 nights | `RangeSummary`: a bucket for every step in the range, including empty buckets, and a link to the trends page |
| `summary.lastNight` | nothing | `LastNightSummary`: last night's status, plus the night's numbers and arrival time once the night's data has arrived |
| `summary.settingsChanges` | `NightRange`: `{from, to}` | each `SettingChange` in the range, in the device's units |

`step` is `night`, `week` (ISO weeks starting Monday), or `month`. The trends page's toggle, its URLs, and `summarize_nights` all use these values; the toggle labels `night` as "Day".

`trendsLink(range)` returns the trends page's path for a range and step, for example `/trends/week/2030-01-01/2030-01-31`.

Bucket values and sample percentiles are in display units, such as L/min for leak.

## The summary service

`SummaryService` in `packages/server/src/trends/summary-service.ts` implements the three procedures. `WebChannel` builds one `SummaryService` on the `api` pool, and `McpChannel` builds one on the `agent` pool.

```mermaid
flowchart TD
  A[groupNights makes a bucket per step] --> B[one read-only transaction]
  B --> C[nights rows in the range]
  B --> D[daily_usage days with usage above zero]
  B --> E[period_percentiles rows for the step]
  B --> F[percentiles computed for each cut bucket]
  C --> G[combine, then display units]
  D --> H[usedNights]
  E --> I[samplePercentiles of a whole bucket]
  F --> J[samplePercentiles of a cut bucket]
```

`groupNights` in `trends/buckets.ts` returns a bucket for every night, week, or month that overlaps the range, and marks a bucket as cut when the range leaves out some of its nights. `combine` in `trends/combine.ts` reduces a bucket's `nights` rows to one value per metric. `toBuckets` joins the rows to the buckets and converts every value to display units.

The four statements run in one transaction, so they read the same snapshot. A bucket's counts and values come from the same data even if an import finishes during the call. At most two buckets are cut, the first and the last.

Each `SummaryService` method runs in a span that records the pool and the method's own values:

- `SummaryService.range`: the step, the number of nights, the number of buckets, and the number of buckets that `range` computed percentiles for
- `SummaryService.lastNight`: the status
- `SummaryService.settingsChanges`: the number of changes

`summary.settingsChanges` returns the rows of `settings_changes` for the nights in the range, ordered by night and then by setting. [Ingest](ingest.md) writes these rows from STR.edf.

## Last night

`@airway/contract/api/last-night` decides whether last night's data has arrived. `summary.lastNight` calls it, and the Last night card shows the status that `summary.lastNight` returns.

`lastNightKey(now, zone)` is today's date in the home time zone, minus one day. `dataMissing(strDay, folderImported, now, { zone, cutoff })` takes `cutoff`, which is `AIRWAY_DATA_MISSING_CUTOFF`, a time of day in the home time zone that defaults to 15:00 ([Configuration](configuration.md)). It returns one of four statuses:

```mermaid
flowchart TD
  A{Folder imported?} -->|yes| arrived
  A -->|no| B{STR.edf usage is zero?}
  B -->|yes| unused
  B -->|"no, or no record"| C{Before the cutoff, home time?}
  C -->|yes| pending
  C -->|no| missing
```

`summary.lastNight` reads last night's `nights` row and `daily_usage` row. The night's DATALOG folder counts as imported when the `nights` row exists. For an `arrived` night, the result includes the row's `arrived_at` and the row's metrics in display units. For a `pending` or `missing` night, it includes `deadline`, the instant of the cutoff on the day after the night. `dataDeadline(night, home)` computes it, and the card shows it in the home time zone.

A night with no STR.edf record counts as used. STR.edf arrives with the night's files. When the files haven't arrived, STR.edf has no record for last night either, so the night's status is `pending` before the cutoff and `missing` after it. Set the cutoff after the time a normal night's files arrive.

### The Last night card

`LastNightCard` in `packages/web/src/trends/LastNightCard.tsx` shows the `LastNightSummary` at the top of the trends page. Its title includes the night's dates, such as "Last night Tue, Dec 1 → Wed, Dec 2". `summary.lastNight` decides the status and the deadline, and the card only formats them.

The card's grid has 2 columns on a phone, 4 from 640 px, and 8 from 1024 px. Usage and AHI each span two columns. The AHI cell shows the AHI and, beside it in smaller type, the obstructive, central, and hypopnea indexes in two columns. When the night's unclassified apnea index is above 0, the cell shows it too, so the indexes add up to the AHI. The other four cells show leak P95, pressure P95, sessions, and the longest unbroken stretch. The pressure P95 caption also shows the median pressure. `nightsUnit` and `measureParts` read units and rounding from the registry, as they do for the tiles. A figure whose value is null shows an en dash.

| Status | Label beside the title | Message | Figures |
|---|---|---|---|
| `arrived` | none | none | The night's values |
| `pending` | Pending | "Last night’s data hasn’t arrived yet. After 3:00 PM EST the card shows it as missing." | En dashes |
| `missing` | Missing | "Last night’s data didn’t arrive by 3:00 PM EST." | En dashes |
| `unused` | Not used | "The machine recorded no use last night." | `0h 0m` for usage, en dashes for the rest |

In the pending and missing messages, `formatInstant` shows the result's `deadline` in the home time zone, such as `3:00 PM EST`.
