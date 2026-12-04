// Registers the charts and components that airway uses, so the build leaves the rest of ECharts
// out. Lint rejects ECharts imports in every other file.
import { HeatmapChart, LineChart } from "echarts/charts";
import type { HeatmapSeriesOption, LineSeriesOption } from "echarts/charts";
import {
  BrushComponent,
  DataZoomComponent,
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import type {
  BrushComponentOption,
  DataZoomComponentOption,
  GridComponentOption,
  MarkAreaComponentOption,
  MarkLineComponentOption,
  TooltipComponentOption,
  VisualMapComponentOption,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([
  LineChart,
  HeatmapChart,
  GridComponent,
  DataZoomComponent,
  VisualMapComponent,
  TooltipComponent,
  MarkLineComponent,
  MarkAreaComponent,
  BrushComponent,
  CanvasRenderer,
]);

export { echarts };

/** Resolves to a series that `Chart` can draw. */
export type ChartSeries = LineSeriesOption | HeatmapSeriesOption;

/** Resolves to an ECharts option that uses only the registered charts and components. */
export type ChartOption = echarts.ComposeOption<
  | ChartSeries
  | GridComponentOption
  | DataZoomComponentOption
  | VisualMapComponentOption
  | TooltipComponentOption
  | MarkLineComponentOption
  | MarkAreaComponentOption
  | BrushComponentOption
>;
