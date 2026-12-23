import { isTimeScale, type TimeAxis } from "./axes.ts";

/**
 * Resolves to a point on a chart: its bucket's x value and the index of its series. On a night
 * axis, `x` is the bucket's first night as an ISO date. On an hour axis, it's the hour. On an
 * instant, wall, or date axis, it's the point's time in epoch milliseconds.
 */
export type ChartPick = { x: string | number; seriesIndex: number };

/** Resolves to the fields of a series that `getSeriesPoints` reads. */
type SeriesData = { type?: string; data?: unknown };

const toPointValue = (value: unknown): number | null => (typeof value === "number" ? value : null);

/**
 * Returns each line series' points that have a value, as `[x, y]` pairs. On a category axis, `x`
 * is the bucket's index. On an instant, wall, or date axis, it's the point's time in epoch
 * milliseconds. Returns an empty list for a heatmap series.
 */
export function getSeriesPoints(series: SeriesData[], axis: TimeAxis): [number, number][][] {
  return series.map(({ type, data }) => {
    const values: unknown[] = type === "line" && Array.isArray(data) ? data : [];

    return values.flatMap((value, index): [number, number][] => {
      const [x, y] =
        isTimeScale(axis) && Array.isArray(value)
          ? [toPointValue(value[0]), toPointValue(value[1])]
          : [index, toPointValue(value)];

      return x === null || y === null ? [] : [[x, y]];
    });
  });
}

/** Returns the x value that `ChartPick` uses for the point at `x` on `axis`. */
function pickX(axis: TimeAxis, x: number): string | number | undefined {
  switch (axis.kind) {
    case "night":
      return axis.buckets[x]?.toString();
    case "hour":
      return axis.hours[x];
    case "instant":
    case "wall":
    case "date":
      return x;
  }
}

/**
 * Returns the point that a click at `at`, in axis units, picks from `points`. It takes the x
 * nearest to `at[0]` that has a value in some series, then the series whose value there is nearest
 * to `at[1]`. Returns null when no series has a value.
 */
export function pickPoint(
  axis: TimeAxis,
  points: [number, number][][],
  at: [number, number],
): ChartPick | null {
  const findNearest = <T>(items: T[], computeDistance: (item: T) => number): T | undefined =>
    items.reduce<T | undefined>(
      (best, item) =>
        best === undefined || computeDistance(item) < computeDistance(best) ? item : best,
      undefined,
    );
  const x = findNearest(
    points.flat().map(([px]) => px),
    (px) => Math.abs(px - at[0]),
  );

  if (x === undefined) {
    return null;
  }

  const candidates = points.flatMap((line, seriesIndex) =>
    line.filter(([px]) => px === x).map(([, y]) => ({ seriesIndex, y })),
  );
  const picked = findNearest(candidates, ({ y }) => Math.abs(y - at[1]));
  const value = pickX(axis, x);

  return picked === undefined || value === undefined
    ? null
    : { x: value, seriesIndex: picked.seriesIndex };
}

/** Returns the value of `pick`'s series at its bucket, or undefined when the series has none there. */
export function pickValue(
  axis: TimeAxis,
  points: [number, number][][],
  pick: ChartPick,
): number | undefined {
  return points[pick.seriesIndex]?.find(([x]) => pickX(axis, x) === pick.x)?.[1];
}
