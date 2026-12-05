# Trends

This page covers airway's trends page and the summary procedures that supply its figures.

The trends page has its route but shows only its title. The summary procedures return the data it will draw.

## The trends route

The trends page's path is `/trends/$step/$from/$to`, the path that the contract's `trendsLink` builds. For example, `/trends/week/2030-01-01/2030-01-31` shows January 2030 by week. `parseTrendsParams` in `packages/web/src/trends/params.ts` parses the three params with the contract's `SummaryRange` schema, so the page accepts the same ranges that `summary.range` does. The page shows the not-found panel when:

- the step isn't `night`, `week`, or `month`
- a date isn't an ISO calendar date
- `from` is after `to`
- the range covers more than 3,660 nights

`/trends` redirects to the range that `defaultRange(last)` returns, a weekly range over the 90 nights that end on `last`, the last imported night. The router reads `last` from `nights` in the router's context. Before the first import, `nights` is null, and `/trends` shows "No nights yet".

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

`SummaryService` in `packages/server/src/trends/summary-service.ts` implements the three procedures. `createServices` builds two: one on the `api` pool for the web app and one on the `agent` pool for agents.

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

The `summary.range` span records the pool, the step, the night count, the bucket count, and how many buckets it computed percentiles for. The `summary.lastNight` span records the status, and the `summary.settingsChanges` span records the number of changes.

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
