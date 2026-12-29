import { buildInstantOption } from "../charts/axes.ts";
import { echarts, type ChartOption, type CustomSeries } from "../charts/echarts.ts";
import { EVENT_COLORS, type ChartTheme } from "../charts/theme.ts";
import { fitBandLabel, getBandSpan } from "./eventBand.ts";
import { getEventEnd } from "./events.ts";
import type { TimeRange } from "./extent.ts";
import { formatLaneLabel, getLaneRange, LANES } from "./lanes.ts";
import type { WaveformData } from "./model.ts";
import { toLanePoints } from "./points.ts";
import { createWaveformTooltip, type ShadedStretches } from "./tooltip.ts";

const MAX_TICKS = 6;
// Every size is in pixels. The event band is at the chart's top. A lane's label is above its plot,
// and the time labels are below the last plot.
const BAND_HEIGHT = 14;
const BAND_GAP = 6;
// A narrower outline has no visible gap between its two sides.
const MIN_OUTLINE = 4;
const LABEL_HEIGHT = 24;
const LABEL_GAP = 6;
const TIME_LABELS_HEIGHT = 24;
// The event band's grid, axes, and series come after the lanes', so a lane has the same index in
// the option as in `LANES`.
const BAND = LANES.length;

/**
 * Returns the distance from the chart's top to the top of each lane's plot, in lane order. A lane's
 * plot is `weight * rowHeight` pixels tall.
 */
function getPlotTops(rowHeight: number): number[] {
  let top = BAND_HEIGHT + BAND_GAP;

  return LANES.map(({ weight }) => {
    const plot = top + LABEL_HEIGHT;

    top = plot + weight * rowHeight;

    return plot;
  });
}

/** Returns the height in pixels of the chart that `buildLanesOption` describes for `rowHeight`. */
export function getWaveformHeight(rowHeight: number): number {
  return (
    BAND_HEIGHT +
    BAND_GAP +
    LANES.reduce((height, { weight }) => height + LABEL_HEIGHT + weight * rowHeight, 0) +
    TIME_LABELS_HEIGHT
  );
}

/**
 * Returns the ECharts option for the empty event band and one empty lane per signal, stacked from
 * top to bottom:
 *
 * - The event band is one row with its own time axis.
 * - Each lane has a time axis, and only the last lane shows the time labels.
 * - Each lane has a y axis. The axis labels only its two ends, and ECharts draws the axis's name
 *   above the plot. ECharts skips the grid lines at the axis's two ends.
 * - Each lane has an empty line in `color`, and its plot is `weight * rowHeight` pixels tall.
 *
 * The chart merges two options into this option. The option from `buildSignalsOption` sets the
 * band's events, the y axes' ranges and names, and the lines' points. The option from
 * `buildTimeOption` sets the time axes' range.
 */
export function buildLanesOption(color: string, rowHeight: number): ChartOption {
  const tops = getPlotTops(rowHeight);
  const last = LANES.length - 1;

  return {
    // Links the band's and the lanes' x axes, so ECharts draws the axis pointer's line across the
    // band and every lane. Over a lane, the line is at the time of the point in that lane that is
    // nearest to the mouse pointer. Over the band, the line is at the mouse pointer. The tooltip
    // shows every lane's value at the line's time.
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: { trigger: "axis" },
    grid: [
      ...LANES.map(({ weight }, index) => ({
        left: 0,
        right: 0,
        top: tops[index] ?? 0,
        height: weight * rowHeight,
        // By default, ECharts narrows the last plot to fit its time labels, and its time axis is
        // then shorter than the other lanes' axes.
        outerBoundsMode: "none" as const,
      })),
      { left: 0, right: 0, top: 0, height: BAND_HEIGHT, outerBoundsMode: "none" },
    ],
    xAxis: [
      ...LANES.map((_, index) => ({
        type: "time" as const,
        gridIndex: index,
        axisLabel: {
          show: index === last,
          // Keeps the first and last time labels inside the plot's width.
          alignMinLabel: "left" as const,
          alignMaxLabel: "right" as const,
        },
      })),
      { type: "time", gridIndex: BAND, axisLabel: { show: false }, splitLine: { show: false } },
    ],
    yAxis: [
      ...LANES.map((_, index) => ({
        type: "value" as const,
        gridIndex: index,
        nameLocation: "end" as const,
        nameGap: LABEL_GAP,
        nameTextStyle: { align: "left" as const },
        // Hides the grid lines at the axis's ends, so the only grid line is a symmetric lane's line
        // at zero.
        splitLine: { showMinLine: false, showMaxLine: false },
        axisLabel: {
          inside: true,
          margin: 0,
          verticalAlignMinLabel: "bottom" as const,
          verticalAlignMaxLabel: "top" as const,
        },
      })),
      { type: "value", gridIndex: BAND, show: false, min: 0, max: 1 },
    ],
    series: LANES.map(({ name }, index) => ({
      type: "line",
      name,
      xAxisIndex: index,
      yAxisIndex: index,
      lineStyle: { color, width: 1 },
      // Hides the symbol on each point of the line, because the tooltip reads each value at the
      // hovered time.
      symbol: "none",
      emphasis: { disabled: true },
    })),
  };
}

/** Resolves to a rectangle's position and size in the event band, in pixels. */
type BandShape = { x: number; y: number; width: number; height: number };

/**
 * Returns the shape of an excluded event, whose rectangle starts at `x` and is `width` pixels wide.
 * The shape is the rectangle's outline, or the rectangle's top half when the rectangle is narrower
 * than `MIN_OUTLINE`. The canvas draws a 1 px line centered on a shape's edge, so the outline's
 * edges are half a pixel inside whole pixels.
 */
function getExcludedShape(x: number, width: number): BandShape {
  if (width < MIN_OUTLINE) {
    return { x, y: 0, width, height: BAND_HEIGHT / 2 };
  }

  const left = Math.round(x);

  return {
    x: left + 0.5,
    y: 0.5,
    width: Math.round(x + width) - left - 1,
    height: BAND_HEIGHT - 1,
  };
}

/** Resolves to the colors that the event band reads from the chart's theme. */
type BandTheme = Pick<ChartTheme, "text" | "background" | "events">;

/**
 * Returns the event band's series, which draws a rectangle for each event in `events`:
 *
 * - The rectangle is in the event type's color from `theme.events`, or in `theme.text` for a type
 *   without a color. `getExcludedShape` returns the shape of an event that the adjusted AHI
 *   excludes.
 * - `getBandSpan` returns the rectangle's left edge and width.
 * - `fitBandLabel` returns the label inside the rectangle. The label is in `theme.background`, or in
 *   `theme.text` inside an outline.
 *
 * The band is a series in the lanes' chart, so the tooltip's line crosses it and the reader can
 * zoom and pan over it.
 */
function buildBandSeries(events: WaveformData["events"], theme: BandTheme): CustomSeries {
  return {
    type: "custom",
    xAxisIndex: BAND,
    yAxisIndex: BAND,
    // The tooltip lists the events at the hovered time, so the rectangles ignore pointer events.
    silent: true,
    // Excludes the band's events from the points that the tooltip reads its time from. Over the
    // band, a tooltip that included the events would show the start of the nearest event, not the
    // hovered time.
    tooltip: { show: false },
    data: events.map((event) => [event.ts.epochMilliseconds, getEventEnd(event)]),
    renderItem: ({ dataIndex }, api) => {
      const { type = "", excludedBy = null } = events[dataIndex] ?? {};
      const outlined = excludedBy !== null;
      const [start = 0] = api.coord([api.value(0), 0]);
      const [end = 0] = api.coord([api.value(1), 0]);
      // Every grid is as wide as the chart.
      const { x, width } = getBandSpan(start, end, api.getWidth());
      const name = EVENT_COLORS[type];
      const color = name === undefined ? theme.text : theme.events[name];
      const font = api.font({});

      return {
        type: "rect",
        shape: outlined ? getExcludedShape(x, width) : { x, y: 0, width, height: BAND_HEIGHT },
        style: outlined && width >= MIN_OUTLINE ? { fill: "none", stroke: color } : { fill: color },
        textContent: {
          type: "text",
          style: {
            text: fitBandLabel(type, width, (text) => echarts.format.getTextRect(text, font).width),
            fill: outlined ? theme.text : theme.background,
            font,
          },
        },
        textConfig: { position: "inside" },
      };
    },
  };
}

/**
 * Returns the part of the chart's option that depends on a window's signals and events:
 *
 * - A lane's y axis covers the range that `getLaneRange` returns, and it labels that range's two
 *   ends. The flow lane also has a dotted line at zero.
 * - Each y axis's name is the lane's label, which includes the signal's unit.
 * - ECharts draws a lane's line through the points that `toLanePoints` returns.
 * - The event band draws the window's events in the colors from `theme`.
 *
 * The chart merges this part into the option from `buildLanesOption` when a window's signals
 * arrive.
 */
export function buildSignalsOption(data: WaveformData, theme: BandTheme): ChartOption {
  return {
    yAxis: LANES.map((lane) => {
      const { unit, pieces } = data.signals[lane.signal];
      const { min, max } = getLaneRange(lane, pieces);

      return {
        min,
        max,
        // A symmetric lane has a third grid line at zero.
        interval: lane.symmetric ? max : max - min,
        name: formatLaneLabel(lane, unit),
        axisLabel: { customValues: [min, max] },
      };
    }),
    series: [
      ...LANES.map(({ signal }) => ({ data: toLanePoints(data.signals[signal].pieces) })),
      buildBandSeries(data.events, theme),
    ],
  };
}

/**
 * Returns the part of the chart's option that depends on the stretch that the chart shows:
 *
 * - The band's time axis and every lane's time axis run from `range.from` to `range.to`, with
 *   their ticks on round times in `zone`.
 * - The tooltip uses the formatter that `createWaveformTooltip` returns for `range`.
 *
 * The chart merges this part into the option from `buildLanesOption` each time the stretch changes.
 */
export function buildTimeOption(
  data: WaveformData,
  range: TimeRange,
  zone: string,
  stretches: ShadedStretches,
): ChartOption {
  const time = buildInstantOption(range, zone, MAX_TICKS);

  return {
    tooltip: { formatter: createWaveformTooltip(data, range, zone, stretches) },
    xAxis: Array.from({ length: BAND + 1 }, () => time),
  };
}
