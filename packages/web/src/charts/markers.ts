import { SummaryStep } from "@airway/contract/api/summary";
import { toZonelessX, type TimeScaleAxis } from "./axes.ts";

/**
 * Resolves to a settings change or a note on `night`. A chart marks it on the x axis and shows `label` in the chart's tooltip.
 */
export type Marker = { kind: "settings" | "note"; night: Temporal.PlainDate; label: string };

/**
 * Maps each kind of marker to the SVG path data of its shape, in a 10 by 10 box: a diamond for a
 * settings change and an up-pointing triangle for a note. The chart canvas and the tooltip both
 * draw these paths. Text glyphs such as `◆` and `▲` come from different fallback fonts, so they
 * would render at different sizes.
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
export function getBucketStart(night: Temporal.PlainDate, step: SummaryStep): Temporal.PlainDate {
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
export function groupMarkersByBucket(
  markers: Marker[],
  step: SummaryStep,
  buckets: Temporal.PlainDate[],
): MarkerBucket[] {
  const sorted = markers.toSorted((a, b) => Temporal.PlainDate.compare(a.night, b.night));

  return buckets.flatMap((bucket) => {
    const inBucket = sorted.filter(({ night }) => getBucketStart(night, step).equals(bucket));

    return inBucket.length === 0 ? [] : [{ x: bucket.toString(), markers: inBucket }];
  });
}

/**
 * Resolves to the x values, in epoch milliseconds, where a marker can go: from `from` up to, but
 * not including, `to`.
 */
type XRange = [from: number, to: number];

/**
 * Returns a function that maps a night to the x range where the night's markers can go on `axis`. On an
 * `instant` axis, a night runs from noon to noon in `zone`, and on a `wall` axis from 12:00 to
 * 12:00. On a `date` axis, the marker goes on the first night of the `step` bucket that contains
 * the night. `step` defaults to `SummaryStep.Night`, because a `date` axis without a step has one point per night.
 */
export function createNightRange(
  axis: TimeScaleAxis,
  zone: string,
): (night: Temporal.PlainDate) => XRange {
  switch (axis.kind) {
    case "instant": {
      const toNoon = (night: Temporal.PlainDate): number =>
        night.toZonedDateTime({ timeZone: zone, plainTime: NOON }).epochMilliseconds;

      return (night) => [toNoon(night), toNoon(night.add({ days: 1 }))];
    }

    case "wall": {
      const toNoon = (night: Temporal.PlainDate): number =>
        toZonelessX(night.toPlainDateTime(NOON));

      return (night) => [toNoon(night), toNoon(night.add({ days: 1 }))];
    }

    case "date": {
      const { step = SummaryStep.Night } = axis;

      return (night) => {
        const start = getBucketStart(night, step);

        return [toZonelessX(start), toZonelessX(start.add({ days: 1 }))];
      };
    }
  }
}

/**
 * Groups `markers` by the x value on a time scale axis where `Chart` draws them, and returns the
 * groups in x order. Each marker goes on the earliest of `times` in `getRange(marker.night)`, and
 * `groupMarkersByTime` leaves out a marker whose range has no data. `times` lists the x value of
 * each point that has data, in epoch milliseconds.
 */
export function groupMarkersByTime(
  markers: Marker[],
  times: number[],
  getRange: (night: Temporal.PlainDate) => XRange,
): MarkerBucket[] {
  const sorted = times.toSorted((a, b) => a - b);
  const placed = Map.groupBy(
    markers.flatMap((marker) => {
      const [from, to] = getRange(marker.night);
      const x = sorted.find((time) => time >= from && time < to);

      return x === undefined ? [] : [{ x, marker }];
    }),
    ({ x }) => x,
  );

  return [...placed.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([x, group]) => ({ x, markers: group.map(({ marker }) => marker) }));
}
