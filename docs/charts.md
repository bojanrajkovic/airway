# Charts

This page covers the shared chart component that every chart uses.

Every chart in the web app uses the `Chart` component in `packages/web/src/charts/Chart.tsx`. `Chart` draws with [ECharts](https://echarts.apache.org) through [echarts-for-react](https://github.com/hustcc/echarts-for-react), in the colors and sizes from `tokens.css`.

```tsx
<Chart
  aria-label="AHI per night, Nov 10 to Nov 23, between 1.2 and 3.6."
  height={160}
  option={{ xAxis: { type: "category", data: nights }, yAxis: { type: "value" } }}
  series={[{ type: "line", name: "AHI", data: ahi }]}
/>
```

`Chart` takes these props:

| Prop | What it holds |
|---|---|
| `aria-label` | A sentence that describes what the chart shows. Required |
| `aria-describedby` | The ID of an element, such as the results table, that shows the chart's data as text |
| `height` | The chart's height in pixels. The chart fills its container's width and redraws when the container resizes |
| `series` | The line and heatmap series |
| `option` | Every other ECharts option, such as the axes and the visual map |

ECharts draws on a `<canvas>`, and screen readers can't read the text on a canvas. So `Chart` sets `role="img"` on its container and requires `aria-label`. When the second series is a line, `Chart` draws it dashed, so readers can tell the two series apart without color.

## Allowed imports

`src/charts/echarts.ts` is the only file that imports ECharts. It registers the parts of ECharts that airway uses:

- the line and heatmap charts
- the grid, data zoom, visual map, tooltip, mark line, mark area, and brush components
- the canvas renderer

The build leaves the rest of ECharts out. `echarts.ts` exports the ECharts core as `echarts`, along with the `ChartOption` and `ChartSeries` types, which accept only the registered parts.

Oxlint's `no-restricted-imports` rule reports an import of `echarts` or `echarts/*` in any other file under `packages/web`. It also reports an import of the root `echarts-for-react` entry, which loads all of ECharts. `Chart.tsx` imports `echarts-for-react/lib/core` instead and passes it the registered ECharts core in its `echarts` prop. To use another chart type or component, register it in `echarts.ts` and add its option type to `ChartOption`.

## Theme

`src/charts/theme.ts` reads the chart tokens from the page's computed style and builds an ECharts theme from them. ECharts draws on a canvas, which can't read CSS variables, so the theme stores each token's current value.

| ECharts setting | Token |
|---|---|
| Series colors, in order | `--color-series-1` to `-10` |
| Text | `--color-text`, `--font-sans` |
| Axis labels | `--color-text-muted`, `--font-size-axis` |
| Grid lines, dotted | `--color-grid` |
| Line width | `--chart-line-width` |
| Visual map | The `--heatmap-all-*` ramp |
| Tooltip | `--color-page` background, and a `--rule-width` border in `--color-text` |

`useChartTheme()` returns that theme, the four event colors (`--color-event-*`), and the five heatmap ramps (`--heatmap-*`). A chart that colors a series or a heatmap by event type reads those colors from `useChartTheme()`.

`useChartTheme()` reads the tokens again when the device switches between light and dark mode, and each `Chart` redraws with the new values. The theme turns off animation.
