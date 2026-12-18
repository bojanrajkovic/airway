import { SummaryStep } from "@airway/contract/api/summary";
import { zonelessX, type TimeScaleAxis } from "./axes.ts";

/**
 * Resolves to a settings change or a note on `night`. A chart marks it on its x axis and shows
 * `label` in its tooltip.
 */
export type Marker = { kind: "settings" | "note"; night: Temporal.PlainDate; label: string };

/**
 * Maps each kind of marker to the SVG path data of its shape, in a 10 by 10 box: a diamond for a
 * settings change and an up-pointing triangle for a note. The chart canvas and the tooltip both
 * draw these paths.
 */
export const MARKER_PATHS: Record<Marker["kind"], string> = {
  settings: "M5 0L10 5L5 10L0 5Z",
  note: "M5 0L10 10L0 10Z",
};

/** Lists the kinds of marker in the order that charts and legends show them. */
export const MARKER_KINDS: Marker["kind"][] = ["settings", "note"];

/** Maps each kind of marker to its name in a chart's legend. */
export const MARKER_LABELS: Record<Marker["kind"], string> = {
  settings: "settings change",
  note: "note",
};

/**
 * Resolves to the markers that a chart draws at `x`. On a night axis, `x` is the bucket's first night
 * as an ISO date. On an `instant`, `wall`, or `date` axis, it's a point's x in epoch milliseconds.
 */
export type MarkerBucket = { x: string | number; markers: Marker[] };

const NOON = Temporal.PlainTime.from("12:00");

/**
 * Returns the first night of the `step` bucket that contains `night`. A night step returns `night`,
 * a week step returns the Monday of its ISO week, and a month step returns the 1st of its month.
 */
export function bucketStart(night: Temporal.PlainDate, step: SummaryStep): Temporal.PlainDate {
  switch (step) {
    case SummaryStep.Night:
      return night;
    case SummaryStep.Week:
      return night.subtract({ days: night.dayOfWeek - 1 });
    case SummaryStep.Month:
      return night.with({ day: 1 });
  }
}

/**
 * Groups `markers` by the `step` bucket that contains their night, in the order of `buckets`, and
 * sorts each group by night. It leaves out the markers whose bucket isn't in `buckets`.
 */
export function markerBuckets(
  markers: Marker[],
  step: SummaryStep,
  buckets: Temporal.PlainDate[],
): MarkerBucket[] {
  const sorted = markers.toSorted((a, b) => Temporal.PlainDate.compare(a.night, b.night));

  return buckets.flatMap((bucket) => {
    const inBucket = sorted.filter(({ night }) => bucketStart(night, step).equals(bucket));

    return inBucket.length === 0 ? [] : [{ x: bucket.toString(), markers: inBucket }];
  });
}

/**
 * Returns the function that gives the x where a night starts on `axis`, in epoch milliseconds. On
 * an `instant` axis, a night starts at noon in `zone`, and on a `wall` axis at noon on its date. On
 * a `date` axis, a night is its own date.
 */
export function nightStart(
  axis: TimeScaleAxis,
  zone: string,
): (night: Temporal.PlainDate) => number {
  switch (axis.kind) {
    case "instant":
      return (night) =>
        night.toZonedDateTime({ timeZone: zone, plainTime: NOON }).epochMilliseconds;
    case "wall":
      return (night) => zonelessX(night.toPlainDateTime(NOON));
    case "date":
      return zonelessX;
  }
}

/**
 * Groups `markers` by the time on a time scale axis where `Chart` draws them. Each marker goes on
 * the earliest of `times` in its night, which runs from `start(night)` to the next night's start.
 * `times` lists the x of each point that has data, in epoch milliseconds. It leaves out a marker
 * whose night has no data. It returns the groups in time order.
 */
export function timeMarkers(
  markers: Marker[],
  times: number[],
  start: (night: Temporal.PlainDate) => number,
): MarkerBucket[] {
  const sorted = times.toSorted((a, b) => a - b);
  const placed = Map.groupBy(
    markers.flatMap((marker) => {
      const [from, to] = [start(marker.night), start(marker.night.add({ days: 1 }))];
      const x = sorted.find((time) => time >= from && time < to);

      return x === undefined ? [] : [{ x, marker }];
    }),
    ({ x }) => x,
  );

  return [...placed.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([x, group]) => ({ x, markers: group.map(({ marker }) => marker) }));
}
