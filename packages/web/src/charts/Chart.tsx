import type { ColumnUnit } from "@airway/contract/registry/units";
import { useEffect, useRef } from "react";
import { useHomeZone } from "../lib/homeZone.tsx";
import { buildAxisOption, findClockChangeLines, type TimeAxis } from "./axes.ts";
import { EChart } from "./EChart.tsx";
import type { ChartOption, ChartSeries, EChartsType } from "./echarts.ts";
import {
  MARKER_PATHS,
  MARKER_KINDS,
  groupMarkersByBucket,
  createNightRange,
  groupMarkersByTime,
  type MarkerBucket,
} from "./markers.ts";
import { pickPoint, pickValue, getSeriesPoints, type ChartPick } from "./pick.ts";
import { useChartTheme, type ChartTheme } from "./theme.ts";
import { createAxisTooltip, createCellTooltip } from "./tooltip.ts";

/**
 * Resolves to a heatmap cell's category values: its column on the x axis and its row on the y axis.
 */
export type ChartCell = { x: string; row: string };

// The mockups draw the second series with 4 px dashes and 3 px gaps.
const DASHED = [4, 3];
// Six labels such as `01:00 EST` fit across a phone.
const MAX_TICKS = 6;
// A 20 px top margin fits a marker's shape, or the "Clocks change" text, above its line.
// `MARKER_Y` centers the shape 10 px from the top.
const MARKER_GRID = { top: 20 };
const CLOCK_CHANGE_LABEL = "Clocks change";
const MARKER_Y = 10;
const MARKER_SIZE = 8;
// When a bucket has two shapes, `buildMarkPoint` moves each one 5 px to either side of the line.
const MARKER_OFFSET = 5;
// The selected point is a little larger than a lone point's 5 px dot.
const SELECTED_SIZE = 9;
// The width in pixels of the band on the selected bucket.
const BAND_WIDTH = 24;

/**
 * Returns the `markLine` option that draws a dotted vertical line on each bucket in `buckets` and
 * at each x in `clockChanges`. ECharts doesn't show a line's own tooltip when the chart uses an axis
 * tooltip, so the lines are `silent` and the axis tooltip lists the markers.
 *
 * A line at a clock change has the text "Clocks change" above it. The text starts at the line when
 * the line is in the left half of the axis and ends at the line when the line is in the right
 * half, so the chart's edge never cuts the text off. `middle` is the x halfway along the axis.
 */
function buildMarkLine(
  buckets: MarkerBucket[],
  clockChanges: number[],
  middle: number,
  theme: ChartTheme,
): NonNullable<ChartSeries["markLine"]> {
  return {
    silent: true,
    symbol: "none",
    label: { show: false },
    lineStyle: { color: theme.marker.line, type: "dotted", width: 1 },
    data: [
      ...buckets.map(({ x }) => ({ xAxis: x })),
      ...clockChanges.map((x) => ({
        xAxis: x,
        label: {
          show: true,
          position: "end" as const,
          formatter: CLOCK_CHANGE_LABEL,
          color: theme.marker.glyph,
          align: x < middle ? ("left" as const) : ("right" as const),
        },
      })),
    ],
  };
}

/**
 * Returns the `markPoint` option that draws one shape from `MARKER_PATHS` for each kind of marker
 * in each bucket, above the bucket's line.
 */
function buildMarkPoint(
  buckets: MarkerBucket[],
  theme: ChartTheme,
): NonNullable<ChartSeries["markPoint"]> {
  return {
    silent: true,
    symbolSize: MARKER_SIZE,
    label: { show: false },
    itemStyle: { color: theme.marker.glyph },
    data: buckets.flatMap(({ x, markers }) => {
      const kinds = MARKER_KINDS.filter((kind) => markers.some((marker) => marker.kind === kind));

      // `y` is in pixels from the chart's top and overrides the y of `coord`.
      return kinds.map((kind, index) => ({
        name: kind,
        coord: [x, 0],
        y: MARKER_Y,
        symbol: `path://${MARKER_PATHS[kind]}`,
        symbolOffset: [kinds.length === 1 ? 0 : (index * 2 - 1) * MARKER_OFFSET, 0],
      }));
    }),
  };
}

/**
 * Returns two series with empty `data` that mark `pick`'s bucket. The first draws a band in the
 * selected-row color behind the lines. The second draws a ring in `color` at `value`. The
 * function omits it when `value` is undefined.
 */
function buildSelectedSeries(
  pick: ChartPick,
  value: number | undefined,
  color: string,
  theme: ChartTheme,
): ChartSeries[] {
  return [
    {
      type: "line",
      data: [],
      silent: true,
      markLine: {
        silent: true,
        // A mark line's z is 5 by default. The lines' z is 2, so 1 puts the band behind them.
        z: 1,
        symbol: "none",
        label: { show: false },
        lineStyle: { color: theme.selected, type: "solid", width: BAND_WIDTH },
        data: [{ xAxis: pick.x }],
      },
    },
    ...(value === undefined
      ? []
      : [
          {
            type: "line" as const,
            data: [],
            silent: true,
            markPoint: {
              silent: true,
              symbol: "circle",
              symbolSize: SELECTED_SIZE,
              label: { show: false },
              itemStyle: { color: theme.card, borderColor: color, borderWidth: 2 },
              data: [{ name: "selected", coord: [pick.x, value] }],
            },
          },
        ]),
  ];
}

/** Resolves to a series with the name and unit that the tooltip shows. */
export type Series = ChartSeries & {
  name: string;
  unit: ColumnUnit;
  /**
   * The indexes of `data` where `buildChartSeries` filled a missing bucket with 0. The tooltip
   * skips them.
   */
  filled?: ReadonlySet<number>;
};

/**
 * Returns the markers that `Chart` draws on `x`. On an `instant`, `wall`, or `date` axis, each group's `x` is the x value of a series point that has data.
 */
function groupAxisMarkers(x: TimeAxis, series: Series[], zone: string): MarkerBucket[] {
  switch (x.kind) {
    case "night":
      return groupMarkersByBucket(x.markers ?? [], x.step, x.buckets);
    case "instant":
    case "wall":
    case "date": {
      const times = getSeriesPoints(series, x).flatMap((points) => points.map(([time]) => time));

      return groupMarkersByTime(x.markers ?? [], times, createNightRange(x, zone));
    }

    case "hour":
      return [];
  }
}

type ChartProps = {
  /** Describes what the chart shows. Screen readers can't read the canvas, so this is required. */
  "aria-label": string;
  /** The ID of an element, such as a table, that shows the chart's data as text. */
  "aria-describedby"?: string;
  /** The chart's height in pixels. The chart fills its container's width. */
  height: number;
  /**
   * The x axis. `Chart` shows its labels and the tooltip's title in the home time zone, except on
   * a `wall` or `date` axis, which has no zone.
   */
  x: TimeAxis;
  series: Series[];
  /** Every other ECharts option, such as the y axis and the grid. */
  option: Omit<ChartOption, "series" | "xAxis" | "tooltip">;
  /** The name of a series to emphasize with ECharts' `highlight` action. */
  highlight?: string;
  /** Receives the bucket under the pointer and the nearest series when the plot is clicked. */
  onSelect?: (pick: ChartPick) => void;
  /** Receives the clicked cell of a heatmap. The chart ignores a click outside the cells. */
  onCellClick?: (cell: ChartCell) => void;
  /** A bucket and series that the chart marks with a vertical line and a larger point. */
  selected?: ChartPick;
  /**
   * Handles a key press while the chart has focus. With it, the chart joins the tab order and has
   * `role="application"`, so a screen reader passes the arrow keys to the chart.
   */
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  /** Runs when the chart loses focus. */
  onBlur?: () => void;
};

/**
 * Draws a chart with ECharts, in the chart theme's colors. Put the chart in a `Card`, because the
 * chart fills the ring on a selected point with the card's color. When the second series is a line, it's dashed, so readers
 * can tell the two series apart without color. The chart redraws when the color scheme changes. A click in the plot picks the bucket under the pointer and the
 * series nearest to it with `pickPoint`.
 */
export function Chart({
  height,
  x,
  series,
  option,
  highlight,
  onSelect,
  onCellClick,
  selected,
  onKeyDown,
  onBlur,
  ...aria
}: ChartProps): React.JSX.Element {
  const theme = useChartTheme();
  const zone = useHomeZone();
  const chart = useRef<EChartsType | null>(null);
  const select = useRef<(pixel: [number, number]) => void>(() => undefined);
  const clickCell = useRef<(value: unknown) => void>(() => undefined);
  const emphasize = (instance: EChartsType): void => {
    instance.dispatchAction({ type: "downplay", seriesIndex: series.map((_, index) => index) });

    if (highlight !== undefined) {
      instance.dispatchAction({ type: "highlight", seriesName: highlight });
    }
  };

  // Runs after every render, because each new option clears the emphasis.
  useEffect(() => {
    if (chart.current !== null) {
      emphasize(chart.current);
    }
  });

  // The chart registers its click listeners once, on mount. This effect updates the refs that the
  // listeners call, so the listeners always call the latest `onSelect` and `onCellClick`.
  useEffect(() => {
    clickCell.current = (value) => {
      if (Array.isArray(value) && typeof value[0] === "string" && typeof value[1] === "string") {
        onCellClick?.({ x: value[0], row: value[1] });
      }
    };

    select.current = (pixel) => {
      const instance = chart.current;

      if (onSelect === undefined || instance?.containPixel({ gridIndex: 0 }, pixel) !== true) {
        return;
      }

      // A category axis returns the bucket's index, and a time axis the time in milliseconds.
      const at: unknown = instance.convertFromPixel({ gridIndex: 0 }, pixel);

      if (Array.isArray(at) && typeof at[0] === "number" && typeof at[1] === "number") {
        const pick = pickPoint(x, getSeriesPoints(series, x), [at[0], at[1]]);

        if (pick !== null) {
          onSelect(pick);
        }
      }
    };
  });

  const markers = groupAxisMarkers(x, series, zone);
  const xAxis = buildAxisOption(x, zone, MAX_TICKS);
  const clockChanges = findClockChangeLines(x, xAxis, zone);
  const marked = markers.length > 0 || clockChanges.length > 0;
  const units = series.map(({ unit }) => unit);
  const selectedColor =
    selected === undefined ? undefined : series[selected.seriesIndex]?.itemStyle?.color;
  const chartOption: ChartOption = {
    ...(marked && { grid: MARKER_GRID }),
    ...option,
    xAxis,
    // The axis tooltip shows one y value per series. A heatmap cell has a count for an x and y
    // pair, so a chart with a heatmap uses an item tooltip, which shows the hovered cell.
    tooltip: series.every(({ type }) => type === "line")
      ? { trigger: "axis", formatter: createAxisTooltip(x, series, markers, zone) }
      : { trigger: "item", formatter: createCellTooltip(x, units, zone) },
    series: [
      ...series.map((item, index): ChartSeries => {
        if (index === 0 && marked) {
          return {
            ...item,
            markLine: buildMarkLine(
              markers,
              clockChanges,
              xAxis.type === "time" ? (xAxis.min + xAxis.max) / 2 : 0,
              theme,
            ),
            markPoint: buildMarkPoint(markers, theme),
          };
        }

        return item.type === "line" && index === 1
          ? { ...item, lineStyle: { type: DASHED, ...item.lineStyle } }
          : item;
      }),
      ...(selected === undefined
        ? []
        : buildSelectedSeries(
            selected,
            pickValue(x, getSeriesPoints(series, x), selected),
            typeof selectedColor === "string" ? selectedColor : theme.text,
            theme,
          )),
    ],
  };

  return (
    <EChart
      height={height}
      option={chartOption}
      onReady={(instance) => {
        chart.current = instance;
        emphasize(instance);
        instance.getZr().on("click", ({ offsetX, offsetY }) => {
          select.current([offsetX, offsetY]);
        });
        instance.on("click", { seriesType: "heatmap" }, ({ value }) => {
          clickCell.current(value);
        });
      }}
      {...(onKeyDown === undefined ? {} : { onKeyDown })}
      {...(onBlur === undefined ? {} : { onBlur })}
      {...aria}
    />
  );
}
