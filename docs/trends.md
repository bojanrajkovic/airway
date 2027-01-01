# Trends

This page covers how airway summarizes nights for the trends page and for agents. The AHI (apnea-hypopnea index) is the number of apneas and hypopneas per hour of use.

## Loading

The trends page is at `/trends/$step/$from/$to`, so each range and step has its own URL. The page's figures come from two sources. The night cards and the line tiles read summaries of the `nights` table, and the event heatmap runs a [builder query](query.md) over the machine's events.

```mermaid
flowchart LR
  url["/trends/$step/$from/$to?events=&night="] --> loader["route loader: one batched request"]
  loader --> last["summary.night"] --> card["the night cards"]
  loader --> range["summary.range at the page's step"] --> tiles["therapy tiles"]
  loader --> marks["summary.settingsChanges and notes.list"] -->|markers| tiles
  range -->|nights with detail files| heatmap["event heatmap"]
  loader --> tile["query.tile at the page's step"] -->|events per hour| heatmap
```

For each row, the heatmap needs the number of nights with detail files, because its query leaves out any night, week, or month without events. Without that number, a night without events and a night without detail files would look the same.

## How nights combine

Each point on the trends page covers a night, a week, or a month, and `summarize_nights` returns the same figures to agents. In the registry, each nights column has a `combine` field that sets how airway combines a week's or month's nights, so the page and the agents get the same value.

| Columns | `combine` | A week's value |
|---|---|---|
| The machine's per-hour indexes: `ahi`, `hi`, `ai`, `oai`, `cai`, `uai`, `rin` | `rate` | The nightly values averaged with each night weighted by its usage hours |
| `adjusted_ahi` | `rate` | The nightly values averaged with each night weighted by its adjusted usage |
| The machine's percentiles, such as `leak_p95` | `median` | The median of the nightly values, which is the value on a typical night. With an even number of nights, it's the mean of the two middle values |
| The machine's maxima, such as `leak_max` | `max` | The highest nightly value |
| Durations and counts, such as `usage` and `obstructive_apneas` | `mean` | The mean per used night, on the same scale as one night |

Weighting an index by usage gives the week's total events over its total hours. A plain average would count a two-hour night the same as a nine-hour one. The weighting uses the machine's own nightly scores, so a week with one used night shows exactly that night's index.

Some nights, such as those with only the machine's daily summary, have no [adjusted AHI](scoring.md#adjusted-usage-and-ahi). For a week or month, airway uses the machine's AHI and usage for those nights. Both AHIs then cover the same nights, and they differ only by what airway removed. At the night step, airway leaves the adjusted AHI and adjusted usage of those nights empty.

A week's median leak P95 answers "how high did leak get on a typical night?" The P95 of every sample in the week is a separate figure, and airway computes it only for leak and mask pressure.

For every column except `adjusted_ahi` and `adjusted_usage`, airway leaves out the nights with no value for that column.

A week or month combines every night that has a row in the `nights` table, including nights [without detail files](ingest.md#nights-without-detail-files). Each bucket has four counts, so a reader can spot a half-empty week:

| Count | Number of the bucket's nights that |
|---|---|
| `nights` | fall in the range |
| `usedNights` | have STR.edf usage above zero |
| `summarizedNights` | have a row in the `nights` table, and so contribute to the bucket's values |
| `detailedNights` | are summarized and have imported detail files |

When `detailedNights` is lower than `summarizedNights`, a bucket's AHI covers more nights than its event counts and sample percentiles do. Every metric in a bucket with no summarized nights is null.

Week and month buckets also include leak and mask-pressure percentiles that airway recomputes from the 2 s samples. The trends page draws them as a dashed line beside the machine's percentiles. The AHI tile also draws the adjusted AHI as a dashed line.

[OSCAR](https://www.sleepfiles.com/OSCAR/) (Open Source CPAP Analysis Reporter) also [divides a range's events by its hours](https://gitlab.com/CrimsonNape/OSCAR-code/-/blob/2827f0cb7aafe20b47dca0a4225e13876d0cb790/oscar/statistics.cpp#L993) for the AHI on its Statistics page. For a percentile, that page [ranks all of the range's values together](https://gitlab.com/CrimsonNape/OSCAR-code/-/blob/2827f0cb7aafe20b47dca0a4225e13876d0cb790/oscar/SleepLib/profiles.cpp#L1708), so its figure can differ from airway's median of the nightly values.

## Event heatmap

The heatmap has a column per hour in the home time zone and a row per night, week, or month, to match the page's step. It counts the events that the machine scored and leaves out the candidates that airway scores.

- **Averages.** A cell in a week's or month's row is the mean number of events per night in that hour. The mean covers only the nights with detail files, because the other nights have no events to count. A night's row also shows events per night, so a color stands for the same number at every step.
- **Long ranges.** At the night step, the heatmap covers at most the latest 365 nights of the range. A query returns at most 10,000 series rows to the web app, and a night can have 24 of them. At the week and month steps, the heatmap covers the whole range.
- **Empty cells.** If a row's nights have detail files but no events, every cell in the row is 0. If none of a row's nights have detail files, the row stays blank.
- **Columns.** A night runs from noon to noon, so the hours run across midnight. The columns cover the usual hours of sleep and widen when an event falls outside them.
- **Colors.** Each event type has its own color ramp. "All AHI events" has a separate ramp, so it doesn't look like one of the types. A ramp has a color for each whole number from 0 to 4. For a mean between two whole numbers, the chart blends their two colors. Every cell with 4 or more events has the ramp's top color.

Clicking a cell in a week's or month's row opens the trends page on that row's nights, at the night step. Clicking a cell in a night's row opens the waveform viewer at that hour. If the machine recorded nothing in that hour, the viewer shows the whole night. A separate link under the chart opens the explorer, because the explorer can't draw a heatmap or select a cell.

## The summary service

The summary service reads the figures for the trends page and for `summarize_nights`.

```mermaid
flowchart TD
  A[make a bucket per step] --> B[one read-only transaction]
  B --> C[nights rows in the range]
  B --> D[daily_usage days with usage above zero]
  B --> E[period_percentiles rows for the step]
  B --> F[percentiles computed for each cut bucket]
  C --> G[combine, then display units]
  D --> H[used nights]
  E --> I[sample percentiles of a whole bucket]
  F --> J[sample percentiles of a cut bucket]
```

The statements run in one transaction, so a bucket's counts and values come from the same data even if an import finishes during the call.

A bucket is cut when the range starts or ends partway through its week or month, so only the first and the last bucket can be cut. Ingest stores the sample percentiles of whole weeks and months. The service computes a cut bucket's percentiles from the samples of its nights in the range. The bucket's percentiles then cover the same nights as its other figures.

## One night's status

`summary.night` returns one night's status, and the night's figures when airway has them. Without a date, it returns last night. Last night is yesterday's date in the home time zone, because a night is named for the date it starts on.

```mermaid
flowchart TD
  A{Detail files imported?} -->|yes| recorded
  A -->|no| L{Last night?}
  L -->|yes| B{STR.edf usage is zero?}
  B -->|yes| unused
  B -->|"no, or no record"| C{Before the cutoff, home time?}
  C -->|yes| pending
  C -->|no| missing
  L -->|no| D{What does STR.edf have?}
  D -->|usage above zero| recorded
  D -->|zero usage| unused
  D -->|no record| none
```

If STR.edf has no record for last night, airway treats the night as used. STR.edf contains last night's record only after the night's files arrive. Until then, airway can't tell an unused night from a late one.

An earlier night with only the [daily summary](ingest.md#nights-without-detail-files) is `recorded`, because airway waits for detail files only for last night. Its session count and longest stretch can be empty.

The cutoff is a time of day in the home time zone, set by [`AIRWAY_DATA_MISSING_CUTOFF`](configuration.md). Set it later than the time when a normal night's files arrive. Otherwise the page shows the night as missing every day until the files arrive.

### Paging through nights

The page opens on last night. The arrows above the cards move one calendar night at a time. They also stop on nights without data, so a gap in the data stays visible. While the page shows an earlier night, the address bar shows `/night/<date>`.

- **Calendar.** The button between the arrows opens a calendar. A dot marks each night that has figures. Unused nights and nights without data have no dot. Clicking one still opens the night, and the page says why the figures are missing.
- **Charts.** The charts stay the same when they already include the night. Otherwise, they switch to the seven nights around the night, by day.
- **Copied links.** A `/night/<date>` link has no range, so the charts show the seven nights around the night.
- **Last night before its files arrive.** The charts end on the last imported night, so they can't include last night yet. When the reader goes back to last night, the charts stay the same.

### The comparison with previous nights

Each card shows how far the night's figure is from the figure for the previous 30 calendar nights. `summary.night` combines those nights with the calculations that `summary.range` uses for a week or month, so the cards agree with the tiles. The AHI and usage are averages, and the leak and pressure percentiles are medians. The comparison leaves out nights without figures, and a caption under the cards says how many nights have data.

- **Rounding.** The page rounds both figures before it subtracts them, so the difference matches the numbers on the page.
- **Color.** A difference has no color, because a change in pressure or leak isn't good or bad by itself.
- **AHI.** The comparison uses the machine's AHI, even on a night with adjustments.

### The adjusted AHI

On a night with [adjustments](scoring.md#the-adjusted-ahi), the AHI card shows the machine's AHI and the adjusted AHI side by side, such as "6.0 / 5.6". The machine's AHI comes first and is in bold, because the adjusted AHI isn't a clinical score. The info button beside the two figures opens a list of the adjustments and the events that each one excluded. Each event links to the waveform viewer, so a reader can check it. On other nights, the card shows only the machine's AHI.
