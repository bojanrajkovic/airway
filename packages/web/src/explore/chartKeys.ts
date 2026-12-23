import type { Group } from "@airway/contract/api/query";
import type { ResultChart } from "./chartSeries.ts";
import { toBucketX, type Bucket, type Selection } from "./selection.ts";

/**
 * Resolves to what a key press on an explorer chart does. `move` marks a new selection on the
 * chart. `select` lists the selection's rows, the same as a click.
 * `ignore` leaves the key to the browser.
 */
type ChartKeyAction =
  | { kind: "move"; selection: Selection }
  | { kind: "select"; selection: Selection }
  | { kind: "ignore" };

// Each arrow key's step, as [groups, buckets].
const STEPS: Partial<Record<string, [number, number]>> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
};

const clamp = (index: number, length: number): number => Math.min(Math.max(index, 0), length - 1);

/**
 * Returns what `key` does to the `current` selection on a chart that draws `groups` over
 * `buckets`. Left and Right move one bucket, and Up and Down move one group. All four keys stop at
 * the first and last. Enter selects. When `groups` leaves out the selected group, the keys start
 * from the first group. Without a selected bucket, an arrow key moves to the first bucket.
 */
export function getChartKeyAction(
  key: string,
  current: Selection | null,
  groups: Group[],
  buckets: Bucket[],
): ChartKeyAction {
  const step = STEPS[key];

  if (step === undefined && key !== "Enter") {
    return { kind: "ignore" };
  }

  const groupIndex = Math.max(
    groups.findIndex(({ rank }) => rank === current?.group.rank),
    0,
  );
  const selected = current?.bucket;
  const bucketIndex =
    selected === null || selected === undefined
      ? -1
      : buckets.findIndex((one) => toBucketX(one) === toBucketX(selected));
  const [groupStep, bucketStep] = step === undefined || bucketIndex === -1 ? [0, 0] : step;
  const group = groups[clamp(groupIndex + groupStep, groups.length)];
  const bucket = buckets[clamp(Math.max(bucketIndex, 0) + bucketStep, buckets.length)];

  if (group === undefined || bucket === undefined) {
    return { kind: "ignore" };
  }

  return { kind: step === undefined ? "select" : "move", selection: { group, bucket } };
}

/** Resolves to the points of one chart line, as `buildChartSeries` returns them. */
type LinePoints = { data: (number | null | [number, number | null])[] };

/**
 * Returns the buckets that the arrow keys move through. On a night axis, that's every bucket. On
 * an instant axis, it's each time where one of `lines` has a value, sorted by time.
 */
export function getAxisBuckets(x: ResultChart["x"], lines: LinePoints[]): Bucket[] {
  if (x.kind === "night") {
    return x.buckets;
  }

  const times = new Set(
    lines.flatMap(({ data }) =>
      data.flatMap((point) => (Array.isArray(point) && point[1] !== null ? [point[0]] : [])),
    ),
  );

  return [...times]
    .toSorted((a, b) => a - b)
    .map((time) => Temporal.Instant.fromEpochMilliseconds(time));
}
