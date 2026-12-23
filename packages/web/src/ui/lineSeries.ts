import type { ColumnUnit } from "@airway/contract/registry/units";
import type { Series } from "../charts/Chart.tsx";

// The diameter of the dot that marks a lone point.
const DOT_SIZE = 5;

/**
 * Returns `cell` when it's a finite number, and null for any other value. A chart can't place NaN
 * or an infinite value, so its line breaks there.
 */
export const toNumberOrNull = (cell: unknown): number | null =>
  typeof cell === "number" && Number.isFinite(cell) ? cell : null;

/**
 * Returns, for each value, whether it's present and both of its neighbors are null or missing. A
 * line needs two points, so `buildLineSeries` draws each of these values as a dot.
 */
export function findLonePoints(values: (number | null)[]): boolean[] {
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
 * `filled` contains the indexes of `data` where `buildChartSeries` filled a missing bucket with 0.
 * The tooltip skips those indexes. With a breakdown by night, for example, each group has a row on
 * one night only, so a night's tooltip lists only that night's group.
 */
type Line = {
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
export function buildLineSeries({ name, unit, data, color, dashed, filled }: Line): Series {
  const lone = findLonePoints(data.map((point) => (Array.isArray(point) ? point[1] : point)));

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

/**
 * Resolves to a chart's y axis: either one that ECharts fits to the values, with about
 * `splitNumber` gaps between labels, or one from 0 to `max` with a label every `interval`.
 */
type YAxis =
  | { type: "value"; splitNumber: number }
  | { type: "value"; min: 0; max: number; interval: number };

// The axis ends at one of these numbers times a power of ten, so its middle label has at most two
// significant digits.
const TOPS = [1, 2, 4, 5, 6, 8, 10];

/**
 * Returns the y axis for `lines`: from 0 to a round number at or above the largest value, with one
 * label at the middle. An axis that starts at 0 keeps a small change from filling the chart's
 * height. When a value is below 0, the axis can't start at 0, so the function returns an axis that
 * ECharts fits to the values. When no line has a value, it returns an axis from 0 to 1.
 */
export function buildYAxis(lines: readonly Pick<Line, "data">[]): YAxis {
  const values = lines
    .flatMap(({ data }) => data.map((point) => (Array.isArray(point) ? point[1] : point)))
    .filter((value) => value !== null);

  if (values.some((value) => value < 0)) {
    return { type: "value", splitNumber: 2 };
  }

  const largest = Math.max(0, ...values);
  const power = largest === 0 ? 1 : 10 ** Math.floor(Math.log10(largest));
  // toPrecision removes the error that multiplying by a power below 1 adds, such as 0.6000000001.
  const round = (top: number): number => Number((top * power).toPrecision(12));
  const max = round(TOPS.find((top) => round(top) >= largest) ?? 10);

  return { type: "value", min: 0, max, interval: max / 2 };
}
