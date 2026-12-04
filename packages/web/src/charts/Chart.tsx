import type { ColumnUnit } from "@airway/contract/registry/units";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { useEffect, useRef } from "react";
import { useHomeZone } from "../lib/homeZone.tsx";
import { axisOption, type TimeAxis } from "./axes.ts";
import { echarts, type ChartOption, type ChartSeries, type EChartsType } from "./echarts.ts";
import { useChartTheme } from "./theme.ts";
import { axisTooltip } from "./tooltip.ts";

// The mockups draw the second series with 4 px dashes and 3 px gaps.
const DASHED = [4, 3];
// Six labels such as `01:00 EST` fit across a phone.
const MAX_TICKS = 6;

/** Resolves to a series with the name and unit that the tooltip shows. */
export type Series = ChartSeries & { name: string; unit: ColumnUnit };

type ChartProps = {
  /** Describes what the chart shows. Screen readers can't read the canvas, so this is required. */
  "aria-label": string;
  /** The ID of an element, such as a table, that shows the chart's data as text. */
  "aria-describedby"?: string;
  /** The chart's height in pixels. The chart fills its container's width. */
  height: number;
  /** The x axis. `Chart` shows its labels and the tooltip's title in the home time zone. */
  x: TimeAxis;
  series: Series[];
  /** Every other ECharts option, such as the y axis and the grid. */
  option: Omit<ChartOption, "series" | "xAxis" | "tooltip">;
};

/**
 * Draws a chart with ECharts, in the colors and sizes from tokens.css. When the second series is a
 * line, it's dashed, so readers can tell the two series apart without color. The chart redraws
 * when the color scheme changes.
 */
export function Chart({ height, x, series, option, ...aria }: ChartProps): React.JSX.Element {
  const theme = useChartTheme();
  const zone = useHomeZone();
  const chart = useRef<EChartsType | null>(null);

  // setTheme redraws the chart before the next paint. A theme prop would make echarts-for-react
  // dispose the chart and build a new one a few frames later.
  useEffect(() => {
    chart.current?.setTheme(theme.echarts);
  }, [theme]);

  const chartOption: ChartOption = {
    ...option,
    xAxis: axisOption(x, zone, MAX_TICKS),
    // The axis tooltip shows one y value per series. A heatmap cell has a count for an x and y
    // pair, so only line charts show the axis tooltip.
    tooltip: {
      show: series.every(({ type }) => type === "line"),
      trigger: "axis",
      formatter: axisTooltip(
        x,
        series.map(({ unit }) => unit),
        zone,
      ),
    },
    series: series.map((item, index) =>
      item.type === "line" && index === 1
        ? { ...item, lineStyle: { type: DASHED, ...item.lineStyle } }
        : item,
    ),
  };

  return (
    <ReactEChartsCore
      echarts={echarts}
      onChartReady={(instance) => {
        chart.current = instance;
        instance.setTheme(theme.echarts);
      }}
      option={chartOption}
      notMerge
      style={{ height }}
      // An <img> can't contain a canvas, so the container sets role="img" and screen readers
      // announce its aria-label.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="img"
      {...aria}
    />
  );
}
