import type { ColumnUnit } from "@airway/contract/registry/units";
import type { Series } from "../charts/Chart.tsx";

/** The height in pixels of each chart of a query's result. */
export const CHART_HEIGHT = 160;
// The diameter of the dot that marks a lone point.
const DOT_SIZE = 5;

/**
 * Returns `cell` when it's a finite number, and null for any other value. A chart can't place NaN
 * or an infinite value, so its line breaks there.
 */
export const numberOrNull = (cell: unknown): number | null =>
  typeof cell === "number" && Number.isFinite(cell) ? cell : null;

/**
 * Returns, for each value, whether it's present and both of its neighbors are null or missing. A
 * line needs two points, so `lineSeries` draws each of these values as a dot.
 */
export function lonePoints(values: (number | null)[]): boolean[] {
  return values.map(
    (value, index) =>
      value !== null &&
      (values[index - 1] ?? null) === null &&
      (values[index + 1] ?? null) === null,
  );
}

/**
 * Resolves to one line of a result's chart. `data` has a value per category on a night axis, or
 * `[epochMilliseconds, value]` pairs on a time axis. `unit` is the unit that the tooltip shows.
 * `filled` contains the indexes of `data` where `chartSeries` filled a missing bucket with 0. The
 * tooltip skips those indexes.
 */
export type Line = {
  name: string;
  unit: ColumnUnit;
  data: (number | null)[] | [number, number | null][];
  color: string;
  dashed: boolean;
  filled?: ReadonlySet<number>;
};

/**
 * Returns the ECharts series that draws `line`. The line breaks at a null value, and a point with
 * no value on either side renders as a dot.
 */
export function lineSeries({ name, unit, data, color, dashed, filled }: Line): Series {
  const lone = lonePoints(data.map((point) => (Array.isArray(point) ? point[1] : point)));

  return {
    type: "line",
    name,
    unit,
    data,
    ...(filled !== undefined && { filled }),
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
