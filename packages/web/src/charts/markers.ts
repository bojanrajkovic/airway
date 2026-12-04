import { SummaryStep } from "@airway/contract/api/summary";

/**
 * Resolves to a settings change or a note on `night`. A chart marks it on the night axis and shows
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

/** Resolves to the markers whose nights fall in the bucket that starts on `bucket`. */
export type MarkerBucket = { bucket: Temporal.PlainDate; markers: Marker[] };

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

    return inBucket.length === 0 ? [] : [{ bucket, markers: inBucket }];
  });
}
