// Registers the charts and components that airway uses, so the build leaves the rest of ECharts
// out. To use another chart type or component, register it here and add its option type to
// `ChartOption`.
import { CustomChart, HeatmapChart, LineChart } from "echarts/charts";
import type { CustomSeriesOption, HeatmapSeriesOption, LineSeriesOption } from "echarts/charts";
import {
  AxisPointerComponent,
  BrushComponent,
  DataZoomComponent,
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import type {
  AxisPointerComponentOption,
  BrushComponentOption,
  DataZoomComponentOption,
  GridComponentOption,
  MarkAreaComponentOption,
  MarkLineComponentOption,
  MarkPointComponentOption,
  TooltipComponentOption,
  VisualMapComponentOption,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
// Only the `echarts` root entry exports the type of a tooltip formatter's parameter.
import type { TooltipComponentFormatterCallbackParams } from "echarts";

echarts.use([
  LineChart,
  HeatmapChart,
  CustomChart,
  GridComponent,
  DataZoomComponent,
  VisualMapComponent,
  TooltipComponent,
  AxisPointerComponent,
  MarkLineComponent,
  MarkPointComponent,
  MarkAreaComponent,
  BrushComponent,
  CanvasRenderer,
]);

export { echarts };
export type { EChartsType } from "echarts/core";

/**
 * Resolves to what ECharts passes a tooltip formatter: one point, or an array with a point for each
 * series.
 */
export type TooltipParams = TooltipComponentFormatterCallbackParams;

/** Resolves to a series that `Chart` can draw. */
export type ChartSeries = LineSeriesOption | HeatmapSeriesOption;

/** Resolves to a series that draws each point by calling the series' `renderItem` function. */
export type CustomSeries = CustomSeriesOption;

/** Resolves to an ECharts option that uses only the registered charts and components. */
export type ChartOption = echarts.ComposeOption<
  | ChartSeries
  | CustomSeriesOption
  | GridComponentOption
  | DataZoomComponentOption
  | VisualMapComponentOption
  | TooltipComponentOption
  | AxisPointerComponentOption
  | MarkLineComponentOption
  | MarkPointComponentOption
  | MarkAreaComponentOption
  | BrushComponentOption
>;
