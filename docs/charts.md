# Charts

This page covers the shared chart component that every chart uses.

Every chart in the web app uses the `Chart` component in `packages/web/src/charts/Chart.tsx`. `Chart` draws with [ECharts](https://echarts.apache.org) through [echarts-for-react](https://github.com/hustcc/echarts-for-react), in the colors and sizes from `tokens.css`.

```tsx
<Chart
  aria-label="AHI per night, Nov 10 to Nov 23, between 1.2 and 3.6."
  height={160}
  x={{ kind: "night", step: SummaryStep.Night, buckets: nights }}
  series={[{ type: "line", name: "AHI", unit: { unit: "/h", decimals: 1 }, data: ahi }]}
  option={{ yAxis: { type: "value" } }}
/>
```

`Chart` takes these props:

| Prop | What it holds |
|---|---|
| `aria-label` | A sentence that describes what the chart shows. Required |
| `aria-describedby` | The ID of an element, such as the results table, that shows the chart's data as text |
| `height` | The chart's height in pixels. The chart fills its container's width and redraws when the container resizes. For a chart row, pass `useChartHeight()`. It returns 160, or 128 when the page is narrower than 640 px, so trend tiles, explorer charts, and waveform lanes are the same height |
| `x` | The time axis, described in [Time axes](#time-axes) |
| `series` | The line and heatmap series. Each series has a `name` and a `unit` of type `ColumnUnit`, and the tooltip shows both. A line's optional `filled` set contains the indexes of placeholder points, such as a 0 for a missing bucket. The tooltip skips them |
| `option` | Every other ECharts option, such as the y axis and the visual map |
| `highlight` | The name of a series to emphasize. Optional |
| `onSelect` | Receives the bucket and series of a click in the plot. Optional |
| `selected` | A bucket and series to mark as selected. Optional |
| `onKeyDown` | Handles a key press while the chart has focus. Optional |
| `onBlur` | Runs when the chart loses focus. Optional |

ECharts draws on a `<canvas>`, and screen readers can't read the text on a canvas. So `Chart` sets `role="img"` on its container and requires `aria-label`. With `onKeyDown`, the container joins the tab order and sets `role="application"` in place of `img`. With that role, a screen reader passes the arrow keys to the chart instead of using them to move through the page. When the second series is a line, `Chart` draws it dashed, so readers can tell the two series apart without color.

`Chart` emphasizes the series named in `highlight` with ECharts' `highlight` action. A new option clears the emphasis, so `Chart` dispatches the action again after each render.

A click in the plot calls `onSelect` with a `ChartPick`: the x value of a bucket and the index of a series. `Chart` converts the click's pixel to axis units, and `pickPoint` in `src/charts/pick.ts` picks the point. `pickPoint` takes the bucket nearest the pointer that has a value in some line series, then the series whose value in that bucket is nearest the pointer. On a night axis, the x value is the bucket's first night as an ISO date. On an instant, wall, or date axis, it's the point's time in epoch milliseconds. `Chart` draws the `selected` pick with a solid vertical line on its bucket and a 9 px point on its series.

`Chart` renders `EChart` from `src/charts/EChart.tsx`, which takes a whole ECharts option and owns the ECharts instance. `EChart` sets the role and the ARIA attributes, applies the theme, and passes the instance to `onReady` once. A chart whose option `Chart` can't build, such as one with several grids, renders `EChart` itself.

Each new `option` replaces the chart's option, and ECharts builds every axis and series again. A chart that changes many times a second, such as a chart that the reader zooms, passes the changing parts of its option as `merge` instead. `merge` is a list of options, one for each part that changes separately, such as an axis range and a series' points. ECharts merges each option into the chart in order. A merge changes only the properties that the option sets.

`EChart` merges every option in the list when the chart becomes ready. After that, it merges an option when a render passes a different object at that option's place in the list, so a chart passes the same object until its content changes. ECharts redraws once for all the options that one render changes. A new `option` or a new theme undoes every merge, so `EChart` merges the whole list again after either one. `option` must be a complete option by itself, because `EChart` sets `option` on the chart before it merges the list.

`EChart` watches its container with a `ResizeObserver` and resizes the chart to the container's size. It turns off echarts-for-react's own resizing, which ignores the first resize after a chart mounts. echarts-for-react measures the container with a temporary chart before it creates the real one, so `EChart` holds option updates until the real chart exists. The real chart starts with the latest option and the theme.

When `EChart` unmounts, it clears the chart before echarts-for-react disposes the chart. ECharts stops painting a heatmap's cells after 15 ms and paints the rest in later frames, and a later frame throws if the chart is already disposed. `clear` paints the chart empty, and that paint replaces the unfinished paint.

## Allowed imports

`src/charts/echarts.ts` is the only file that imports ECharts. It registers the parts of ECharts that airway uses:

- the line, heatmap, and custom charts
- the grid, data zoom, visual map, tooltip, axis pointer, mark line, mark point, mark area, and brush components
- the canvas renderer

The build leaves the rest of ECharts out. `echarts.ts` exports the ECharts core as `echarts`, along with the `ChartOption`, `ChartSeries`, and `CustomSeries` types, which accept only the registered parts.

Oxlint's `no-restricted-imports` rule reports an import of `echarts` or `echarts/*` in any other file under `packages/web`. It also reports an import of the root `echarts-for-react` entry, which loads all of ECharts. `EChart.tsx` imports `echarts-for-react/lib/core` instead and passes it the registered ECharts core in its `echarts` prop. To use another chart type or component, register it in `echarts.ts` and add its option type to `ChartOption`.

## Theme

`src/charts/theme.ts` reads the chart tokens from the page's computed style and builds an ECharts theme from them. ECharts draws on a canvas, which can't read CSS variables, so the theme stores each token's current value.

| ECharts setting | Token |
|---|---|
| Series colors, in order | `--color-series-1` to `-10` |
| Text | `--color-text`, `--font-sans` |
| Axis labels and axis names | `--color-text-muted`, `--font-size-axis` |
| Grid lines, dotted | `--color-grid` |
| Line width | `--chart-line-width` |
| Visual map | The `--heatmap-all-*` ramp |
| Marker lines and shapes | `--color-marker-line`, `--color-marker-glyph` |
| Tooltip | `--color-page` background, a `--rule-width` border in `--color-text`, `--radius` corners, and padding of `--space-6` vertically and `--space-8` horizontally |

`useChartTheme()` returns that theme, the text color, the page color, the ten series colors, the four event colors (`--color-event-*`), and the five heatmap ramps (`--heatmap-*`). A chart that sets a series' color itself, for example to color each line by event type, reads the color from `useChartTheme()`. The theme turns off animation.

`useChartTheme()` reads the tokens again when the device switches between light and dark mode. Each `EChart` passes the new theme to ECharts' `setTheme`, which redraws the chart before the next paint and closes an open tooltip.

## Time axes

`Chart` shows every instant in the home time zone, which it reads with `useHomeZone()`. The `x` prop is a `TimeAxis` from `src/charts/axes.ts`, with one of these kinds:

| Kind | Fields | Labels | Tooltip title |
|---|---|---|---|
| `instant` | `from` and `to`, each a `Temporal.Instant`, and optional `markers` ([Markers](#markers)) | `formatTime`, such as `1:00 AM`. With a clock change in the range, `formatInstant`, such as `1:00 AM EST`. On an axis that covers more than one night, a tick at midnight shows its date, such as `Nov 24` | The time, in the same format as the labels. On an axis that covers more than one night, the date and the time, such as `Nov 24, 3:00 AM` |
| `wall` | `from` and `to`, each a `Temporal.PlainDateTime` | The same as on an `instant` axis, without a zone abbreviation | The date and the time, such as `Mar 8, 2:30 AM` |
| `date` | `from` and `to`, each a `Temporal.PlainDate` | `shortNightLabel`, such as `Nov 24` | The date, such as `Nov 24` |
| `night` | `step` (a `SummaryStep`), `buckets` (the first night of each bucket), and optional `markers` ([Markers](#markers)) | `shortNightLabel`, such as `Nov 24` | `nightLabel` for a night. For a week or a month, the first and last nights, such as `Nov 23 – 29` |
| `hour` | `hours` (the hours of the night, such as 21 or 3) and `nights` (the night of each heatmap row) | `hourLabel`, such as `9:00 PM` | Same as the labels |

The data of a line on an `instant`, `wall`, or `date` axis is a list of `[epochMilliseconds, value]` pairs. A `night` or `hour` axis is a category axis, so a line on it has one value per category.

A `wall` axis and a `date` axis ignore the home zone. `zonelessX(value)` returns the x of a `PlainDate` or a `PlainDateTime`. The x is the value's epoch milliseconds when read as UTC. UTC has no clock changes, so a wall time that the home zone's clocks skip has its own position, and every day on the axis has the same width.

A `wall` axis has the ticks that `instantTicks` returns for UTC. A `date` axis has a tick on every nth date, counting from the first. n is the smallest of 1, 2, 3, 4, 7, 14, and 28 that produces at most six ticks. When 28 produces more than six ticks, the ticks are on the first day of every nth month, where n is the smallest of 1, 2, 3, 6, and 12 that produces at most six ticks. When 12 produces more than six too, the ticks are on the first day of the same month every nth year.

ECharts places time-axis ticks on round times in the device's zone or in UTC, so `Chart` computes its own ticks. `instantTicks(from, to, zone, maxTicks)` returns the instants whose wall time in `zone` is a multiple of a step. The steps are 1, 2, 5, 10, 15, and 30 minutes; 1, 2, 3, 6, and 12 hours; and one day. `instantTicks` picks the smallest step that produces at most six ticks. When the range has more than six midnights, it returns every nth midnight, counting from the first. It uses the smallest n in `DAY_STRIDES` that produces at most six ticks. When n is a multiple of seven, every tick falls on the same weekday. `Chart` labels each tick.

When clocks fall back, `instantTicks` places a tick at both instants of the repeated wall time, so the axis shows `1:00 AM EDT`, then `1:00 AM EST`. When clocks spring forward, it skips the missing hour.

An instant axis labels its ticks and its tooltip title with the plain time, such as `11:00 PM`. When `hasClockChange(from, to, zone)` finds a clock change in the axis's range, every label and the title also show the zone's abbreviation, so readers can tell the two `1:00 AM`s apart.

`Chart` draws a dotted vertical line at each clock change on an instant axis, in the color of a marker's line, with the text "Clocks change" above it. The text starts at the line when the line is in the left half of the axis and ends at the line when the line is in the right half, so the chart's edge doesn't cut the text off. `clockChangeLines(axis, option, zone)` returns the x of each line, and `clockChanges(from, to, zone)` returns the instants when clocks change. An axis has these lines only when one of its ticks is at a time other than midnight. When every tick is at midnight, the axis covers days, so the hour that clocks skip or repeat is too narrow to see.

A time alone is ambiguous on an axis that covers more than one night. `Chart` counts an axis as more than one night when it's longer than 25 hours, because a night runs from noon to noon and the night when clocks fall back has 25 hours. On an axis that long, a tick at midnight shows its date, such as `Nov 24`, and the tooltip title starts with the date, such as `Nov 24, 3:00 AM`.

A date without its year is ambiguous on an axis that covers more than one calendar year. `Chart` reads an instant's year in the home zone. On an `instant`, `wall`, or `date` axis that covers more than one calendar year:

- The first tick shows its year on a second line under its label, such as `Nov 24` over `2026`. The first tick of each later year shows its year too.
- The tooltip title shows the date with its year, as in `Nov 24, 2026, 3:00 AM` on an `instant` or `wall` axis and `Nov 24, 2026` on a `date` axis.

A `night` axis's labels never show the year. Its tooltip title shows the year of each date when the axis covers more than one calendar year, as in `Thu, Dec 31, 2026 → Fri, Jan 1, 2027` for a night and `Dec 28, 2026 – Jan 3, 2027` for a week. A `night` axis covers more than one calendar year when the first date in its first bucket's title and the last date in its last bucket's title are in different years.

## Tooltip

A chart whose series are all lines shows an axis tooltip. The tooltip shows the hovered time as its title, then each series' name and value. It leaves out a series whose `filled` set contains the hovered index, because that series has no data at that point. `formatMeasure` rounds the value to its unit's decimals and adds the unit, such as `3.0 /h`. `src/charts/tooltip.ts` builds the tooltip's HTML.

A chart with a heatmap shows the tooltip of the hovered cell instead. Each cell's value is `[x, night, count]`. `x` is the x category, such as `"3"` on an `hour` axis, and `night` is the night as an ISO date. ECharts matches `x` and `night` to the axes' categories by value, so the y axis's `data` must list the nights as ISO dates. The tooltip's title is the night, such as `Tue, Nov 24 → Wed, Nov 25`. Each date in the title has its year when the heatmap's nights cover more than one calendar year, as in a `night` axis's tooltip title. The tooltip reads those nights from the `hour` axis's `nights`. Below the title, one row shows the hour and the count with its unit, such as `3:00 AM` and `2 events`.

```tsx
<Chart
  aria-label="Events per hour of night, one row per night, Nov 10 to Nov 23."
  height={240}
  x={{ kind: "hour", hours: [21, 22, 23, 0, 1, 2, 3], nights }}
  series={[{ type: "heatmap", name: "Events", unit: { unit: "events", decimals: 0 }, data: [["3", "2026-11-24", 2]] }]}
  option={{ yAxis: { type: "category", data: nights.map(String) } }}
/>
```

ECharts sets the tooltip's HTML with `innerHTML`, so a series name such as `<img src=x onerror=alert(1)>` would add an element to the page. `tooltip.ts` escapes every string with `echarts.format.encodeHTML` before it interpolates the string. `encodeHTML` replaces `<`, `>`, `&`, and quotes with HTML entities, so a series name such as `<img src=x>` shows as text.

The page's Content-Security-Policy sets `style-src 'self'`, which blocks `style="…"` attributes in HTML strings. So the tooltip's markup uses classes from `Chart.module.css`. ECharts styles the tooltip's box through the DOM's `style` property, which the policy allows.

`tooltip.ts` exports `tooltipHtml` for a chart that builds its own tooltip, such as the [waveform chart](waveforms.md#tooltip). A row with a `swatch` has a small square before its label, in an event type's color or in the text color. `hoveredX` returns the hovered x value that ECharts passes to an axis tooltip's formatter.

## Markers

Every axis except an `hour` axis can mark settings changes and notes. Each `Marker` in `src/charts/markers.ts` has a `kind`, a `night`, and a `label`:

```tsx
x={{
  kind: "night",
  step: SummaryStep.Week,
  buckets: weeks,
  markers: [{ kind: "settings", night: Temporal.PlainDate.from("2026-11-12"), label: "EPR 3 → 2" }],
}}
```

On a `night` axis, each marker goes on the bucket that contains its night. `bucketStart(night, step)` returns the first night of the `step` bucket that contains `night`. A night step returns `night`, a week step returns the Monday of its ISO week, and a month step returns the 1st of its month.

On an `instant`, `wall`, or `date` axis, `timeMarkers(markers, times, range)` puts each marker on the first point that has data in the range of the marker's night. `times` are the x values of the series' points that have a value. `timeMarkers` leaves out a marker whose range has no data. `nightRange(axis, zone)` returns `range`, a function that maps a night to its range of x values:

| Axis | Night N runs from | To |
| --- | --- | --- |
| `instant` | noon on N in the home zone | noon on N + 1 in the home zone |
| `wall` | 12:00 on N | 12:00 on N + 1 |
| `date` | the first night of the `step` bucket that contains N | the night after that |

On an `instant` axis, the night of a clock change is 23 or 25 hours long. A `wall` axis has no zone, so each of its nights is 24 hours long. When a `date` axis's points are weeks or months, its `step` is `SummaryStep.Week` or `SummaryStep.Month`, and each marker goes on the point of the week or month that contains its night. Without a `step`, a `date` axis has one point per night.

```mermaid
flowchart LR
  marker["Marker on night N"] --> range["range of N"]
  range --> first{"first point with a value in the range?"}
  first -->|yes| draw["line and shape at that point's time"]
  first -->|no| skip["left out"]
```

`Chart` draws a dotted vertical line on each bucket that contains a marker, with a shape above the line: a diamond for a settings change and an up-pointing triangle for a note. When a bucket has both kinds of marker, `Chart` draws the two shapes side by side. When a chart has markers or a clock-change line, `Chart` sets the grid's `top` to 20 px so the shapes and the "Clocks change" text fit above the plot. A `grid` in `option` replaces the 20 px top.

`MARKER_PATHS` in `markers.ts` maps each kind of marker to the SVG path data of its shape, drawn in a 10 by 10 box. `MARKER_LABELS` maps each kind to its name in a legend, and `MarkerShape` draws the shape for a legend's key. The canvas draws each shape as an 8 px ECharts `path://` symbol in a mark point. The tooltip draws the same path in an inline `<svg>`, which `Chart.module.css` sizes and colors. The shapes are SVG paths because text glyphs such as `◆` and `▲` come from different fallback fonts and render at different sizes.

The axis tooltip lists each marker in the hovered bucket after the series values, with the marker's night, shape, and label. `encodeHTML` escapes marker labels and series names. ECharts doesn't show a marker line's own tooltip when the chart uses an axis tooltip, so `Chart` makes the lines and shapes `silent` and lists the markers in the axis tooltip.

## Checking the CSP

Vite's dev server omits the Content-Security-Policy header, so a chart that breaks the policy still works under `pnpm dev`. `vite preview` serves the build with `pageCsp(CSP_NONCE)`, the policy that the server sends with the page. The policy's nonce is the `CSP_NONCE` placeholder, which is also the value of every `nonce` attribute in the build.

Before it loads the app, `src/main.ts` imports `src/zod.ts`, which sets zod's `jitless` option. Without that option, zod calls `Function` to check for eval support, and the policy reports a `script-src` violation.

To check a chart against the policy:

1. Build the web app.
2. Run `vite preview` in `packages/web`.
3. Open the chart's tooltip.
4. Look for CSP violations in the browser console.
