// Splits a range of nights into the buckets that a summary reports. docs/trends.md describes them.
import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";

/** Describes one bucket's nights. `from` and `to` are the bucket's first and last night in the range. */
export type NightBucket = {
  /** `start` is the night, Monday, or 1st that begins the bucket. It can fall before the range. */
  start: Temporal.PlainDate;
  from: Temporal.PlainDate;
  to: Temporal.PlainDate;
  /** `whole` is false when the range's edge cuts nights off the bucket's week or month. */
  whole: boolean;
};

/** Returns the first night of the week or month that contains `night`, or `night` itself for the night step. */
export function startOf(night: Temporal.PlainDate, step: SummaryStep): Temporal.PlainDate {
  switch (step) {
    case SummaryStep.Night: {
      return night;
    }

    case SummaryStep.Week: {
      return night.subtract({ days: night.dayOfWeek - 1 });
    }

    case SummaryStep.Month: {
      return night.with({ day: 1 });
    }
  }
}

const STEP: Record<SummaryStep, Temporal.DurationLike> = {
  [SummaryStep.Night]: { days: 1 },
  [SummaryStep.Week]: { weeks: 1 },
  [SummaryStep.Month]: { months: 1 },
};

/**
 * Returns, in order, a bucket for every night, week, or month that overlaps the range. Weeks
 * start on Monday. Each night of the range falls in exactly one bucket.
 */
export function groupNights({ from, to, step }: SummaryRange): NightBucket[] {
  const buckets: NightBucket[] = [];

  for (
    let start = startOf(from, step);
    Temporal.PlainDate.compare(start, to) <= 0;
    start = start.add(STEP[step])
  ) {
    const end = start.add(STEP[step]).subtract({ days: 1 });
    const cutStart = Temporal.PlainDate.compare(start, from) < 0;
    const cutEnd = Temporal.PlainDate.compare(end, to) > 0;

    buckets.push({
      start,
      from: cutStart ? from : start,
      to: cutEnd ? to : end,
      whole: !cutStart && !cutEnd,
    });
  }

  return buckets;
}
