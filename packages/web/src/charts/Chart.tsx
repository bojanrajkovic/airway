import ReactEChartsCore from "echarts-for-react/lib/core";
import { echarts, type ChartOption, type ChartSeries } from "./echarts.ts";
import { useChartTheme } from "./theme.ts";

// The mockups draw the second series with 4 px dashes and 3 px gaps.
const DASHED = [4, 3];

type ChartProps = {
  /** Describes what the chart shows. Screen readers can't read the canvas, so this is required. */
  "aria-label": string;
  /** The ID of an element, such as a table, that shows the chart's data as text. */
  "aria-describedby"?: string;
  /** The chart's height in pixels. The chart fills its container's width. */
  height: number;
  series: ChartSeries[];
  /** Every ECharts option except `series`, such as the axes and the grid. */
  option: Omit<ChartOption, "series">;
};

/**
 * Draws a chart with ECharts, in the colors and sizes from tokens.css. When the second series is a
 * line, it's dashed, so readers can tell the two series apart without color. The chart redraws
 * when the color scheme changes.
 */
export function Chart({ height, series, option, ...aria }: ChartProps): React.JSX.Element {
  const theme = useChartTheme();

  return (
    <ReactEChartsCore
      echarts={echarts}
      theme={theme.echarts}
      option={{
        ...option,
        series: series.map((item, index) =>
          item.type === "line" && index === 1
            ? { ...item, lineStyle: { type: DASHED, ...item.lineStyle } }
            : item,
        ),
      }}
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
