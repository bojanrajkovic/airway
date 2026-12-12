import type { WaveformData } from "@airway/contract/api/waveform";
import { instantOption } from "../charts/axes.ts";
import type { ChartOption } from "../charts/echarts.ts";
import type { TimeRange } from "./extent.ts";
import { laneLabel, laneRange, LANES } from "./lanes.ts";
import { lanePoints } from "./points.ts";
import { waveformTooltip } from "./tooltip.ts";

const MAX_TICKS = 6;
// Every size is in pixels. A lane's label is above its plot, and the time labels are below the
// last plot.
const LABEL_HEIGHT = 24;
const LABEL_GAP = 6;
const PLOT_HEIGHT = 80;
const TIME_LABELS_HEIGHT = 24;

/** Returns the distance from the chart's top to the top of each lane's plot, in lane order. */
function plotTops(): number[] {
  let top = 0;

  return LANES.map(({ weight }) => {
    const plot = top + LABEL_HEIGHT;

    top = plot + weight * PLOT_HEIGHT;

    return plot;
  });
}

/** The height of the chart that `lanesOption` describes, in pixels. */
export const WAVEFORM_HEIGHT =
  LANES.reduce((height, { weight }) => height + LABEL_HEIGHT + weight * PLOT_HEIGHT, 0) +
  TIME_LABELS_HEIGHT;

/**
 * Returns the ECharts option for one empty lane per signal, stacked from top to bottom:
 *
 * - Each lane has a time axis, and only the last lane shows the time labels.
 * - Each lane has a y axis. The axis labels only its two ends, and ECharts draws the axis's name
 *   above the plot.
 * - Each lane has an empty line in `color`.
 *
 * The chart merges two options into this option. The option from `signalsOption` sets the y axes'
 * ranges and names and the lines' points, and the option from `timeOption` sets the time axes'
 * range.
 */
export function lanesOption(color: string): ChartOption {
  const tops = plotTops();
  const last = LANES.length - 1;

  return {
    // Links the lanes' x axes, so ECharts draws the axis pointer's line across every lane. The line
    // is at the time of the point in the hovered lane that is nearest to the mouse pointer. The
    // tooltip shows every lane's value at that time.
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: { trigger: "axis" },
    grid: LANES.map(({ weight }, index) => ({
      left: 0,
      right: 0,
      top: tops[index] ?? 0,
      height: weight * PLOT_HEIGHT,
      // By default, ECharts narrows the last plot to fit its time labels, and its time axis is
      // then shorter than the other lanes' axes.
      outerBoundsMode: "none",
    })),
    xAxis: LANES.map((_, index) => ({
      type: "time",
      gridIndex: index,
      axisLabel: {
        show: index === last,
        // Keeps the first and last time labels inside the plot's width.
        alignMinLabel: "left",
        alignMaxLabel: "right",
      },
    })),
    yAxis: LANES.map((_, index) => ({
      type: "value",
      gridIndex: index,
      nameLocation: "end",
      nameGap: LABEL_GAP,
      nameTextStyle: { align: "left" },
      axisLabel: {
        inside: true,
        margin: 0,
        verticalAlignMinLabel: "bottom",
        verticalAlignMaxLabel: "top",
      },
    })),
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

/**
 * Returns the part of the chart's option that depends on a window's signals:
 *
 * - A lane's y axis covers the range that `laneRange` returns, and it labels that range's two
 *   ends. The flow lane also has a dotted line at zero.
 * - Each y axis's name is the lane's label, which includes the signal's unit.
 * - ECharts draws a lane's line through the points that `lanePoints` returns.
 *
 * The chart merges this part into the option from `lanesOption` when a window's signals arrive.
 * This part depends only on the signals, so the chart reuses it while the reader zooms or pans.
 */
export function signalsOption(data: WaveformData): ChartOption {
  return {
    yAxis: LANES.map((lane) => {
      const { unit, pieces } = data.signals[lane.signal];
      const { min, max } = laneRange(lane, pieces);

      return {
        min,
        max,
        // A symmetric lane has a third grid line at zero.
        interval: lane.symmetric ? max : max - min,
        name: laneLabel(lane, unit),
        axisLabel: { customValues: [min, max] },
      };
    }),
    series: LANES.map(({ signal }) => ({ data: lanePoints(data.signals[signal].pieces) })),
  };
}

/**
 * Returns the part of the chart's option that depends on the stretch that the chart shows:
 *
 * - Every lane's time axis runs from `range.from` to `range.to`, with its ticks on round times in
 *   `zone`.
 * - The tooltip uses the formatter that `waveformTooltip` returns for `range`.
 *
 * The chart merges this part into the option from `lanesOption` each time the stretch changes.
 */
export function timeOption(data: WaveformData, range: TimeRange, zone: string): ChartOption {
  const time = instantOption(range, zone, MAX_TICKS);

  return {
    tooltip: { formatter: waveformTooltip(data, range, zone) },
    xAxis: LANES.map(() => time),
  };
}
