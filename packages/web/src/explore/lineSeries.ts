import type { ColumnUnit } from "@airway/contract/registry/units";
import type { Series } from "../charts/Chart.tsx";
import { lonePoints } from "./chartSeries.ts";

/** The height in pixels of each of the explorer's charts. */
export const CHART_HEIGHT = 160;
// The diameter of the dot that marks a lone point.
const DOT_SIZE = 5;

/**
 * Resolves to one line of an explorer chart. `data` has a value per category on a night axis, or
 * `[epochMilliseconds, value]` pairs on a time axis. `unit` is the unit that the tooltip shows.
 */
export type Line = {
  name: string;
  unit: ColumnUnit;
  data: (number | null)[] | [number, number | null][];
  color: string;
  dashed: boolean;
};

/**
 * Returns the ECharts series that draws `line`. The line breaks at a null value, and a point with
 * no value on either side renders as a dot.
 */
export function lineSeries({ name, unit, data, color, dashed }: Line): Series {
  const lone = lonePoints(data.map((point) => (Array.isArray(point) ? point[1] : point)));

  return {
    type: "line",
    name,
    unit,
    data,
    connectNulls: false,
    showSymbol: true,
    // ECharts skips symbols on a crowded axis unless `showAllSymbol` is true.
    showAllSymbol: true,
    // Turns off the animation that grows the dots in one by one after the first draw.
    animation: false,
    symbol: "circle",
    symbolSize: (_value: unknown, { dataIndex }: { dataIndex: number }) =>
      lone[dataIndex] === true ? DOT_SIZE : 0,
    itemStyle: { color },
    lineStyle: { type: dashed ? "dashed" : "solid", color },
    // Fades the other lines while `Chart` highlights one line.
    emphasis: { focus: "series", scale: false },
  };
}
