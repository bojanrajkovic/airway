# Charts

Every chart in the web app draws with [ECharts](https://echarts.apache.org), in the colors of the page's theme. Most charts use the `Chart` component in `packages/web/src/charts/Chart.tsx`:

```tsx
<Chart
  aria-label="AHI per night, Nov 10 to Nov 23, between 1.2 and 3.6."
  height={useChartHeight()}
  x={{ kind: "night", step: SummaryStep.Night, buckets: nights }}
  series={[{ type: "line", name: "AHI", unit: { unit: "/h", decimals: 1 }, data: ahi }]}
  option={{ yAxis: { type: "value" } }}
/>
```

ECharts draws on a `<canvas>`, and screen readers can't read the text on a canvas. So `aria-label` is required, and it describes what the chart shows.

For a row of charts, pass `useChartHeight()` as the height. Trend tiles, explorer charts, and waveform lanes all use it, so they're the same height on every page.

`Chart` renders `EChart`, which takes a whole ECharts option. Use `EChart` directly for a chart that `Chart` can't build, such as one with several grids. Each new `option` makes ECharts build every axis and series again. When part of a chart changes many times a second, as in a zoom, pass that part as `merge` instead. ECharts then changes only the properties that `merge` sets.

## Theme

A canvas can't read CSS variables, so `src/charts/theme.ts` copies their values into an ECharts theme. Text, grid, and tooltip colors come from shadcn's variables in `base.css`, and series, event, heatmap, and marker colors come from `tokens.css`. shadcn writes its colors as `oklch()`, which ECharts can't parse, so the theme converts each one to `rgba()`.

`theme.ts` reads the variables again when the device switches between light and dark mode. It also builds a new theme once, when the Geist font finishes loading, because a canvas doesn't redraw text that it drew in a fallback font.

A chart that colors its own series, such as one line per event type, gets the colors from `useChartTheme()`. Put a `Chart` in a `Card`, because `Chart` fills the ring on a selected point with the card's color, `theme.card`. A chart on the page background, such as the waveform viewer, uses `theme.background`.

## Time axes

The `x` prop is a `TimeAxis`, and its `kind` sets how the axis treats time:

- An `instant` axis shows times in the home time zone.
- A `wall` or `date` axis shows clock times or dates that have no zone. It places them as if they were UTC, which has no clock changes. A clock time that the home zone skips still has its own position, and every day has the same width.
- A `night` or `hour` axis has one category for each night, week, or month, or for each hour of the night.

ECharts places its ticks on round times in the device's zone or in UTC, so `Chart` computes its own ticks in the home zone.

On an `instant` axis with a clock change, every time shows the zone's abbreviation, so readers can tell the two `1:00 AM`s apart. A dotted line marks the change, except on an axis that covers whole days, where one hour is too narrow to see.

A time alone is ambiguous on an axis that covers more than one night, so that axis also shows dates. `Chart` counts an axis as more than one night when it's longer than 25 hours, because a night runs from noon to noon and the night when clocks fall back has 25 hours. When an axis covers more than one calendar year, `Chart` shows the year too.

## Tooltip

ECharts sets a tooltip's text with `innerHTML`, so a series name or a note that contains HTML would add elements to the page. Escape every string with `echarts.format.encodeHTML`. Style the markup with Tailwind classes. Write each class name in full in the source, because Tailwind finds the classes to generate by scanning the source text. The chart theme confines the tooltip to the chart's box, because a card clips what overflows it.

`renderTooltipHtml` escapes the strings and adds the classes. Call it from a chart that builds its own tooltip.

## Markers

A marker shows a settings change (a diamond) or a note (a triangle) on the night that it belongs to. Every axis except an `hour` axis can have markers. The chart's tooltip lists the markers at the hovered point.

On a `night` axis, the chart draws a marker at the point for the marker's night, or for the week or month that contains that night. On the other axes, the chart draws the marker at the first point with data in that night, and omits the marker if the night has no data. If a `date` axis has one point per week or month, the chart draws the marker at the point for the week or month that contains the night.
