import { SummaryRange, SummaryStep } from "@airway/contract/api/summary";
import { PlainDateString } from "@airway/contract/dates";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";

// The path stores dates as text, so `PlainDateString` converts them to PlainDates before
// `SummaryRange` checks the range.
const TrendsParams = z
  .object({ step: z.string(), from: PlainDateString, to: PlainDateString })
  .pipe(SummaryRange);

// The trends page opens on about three months of nights, grouped by week.
const DEFAULT_NIGHTS = 90;

/**
 * Parses the trends route's `step`, `from`, and `to` path params into a `SummaryRange`. Returns a
 * `ZodError` when:
 *
 * - a date isn't an ISO date
 * - the step isn't a `SummaryStep`
 * - `from` is after `to`
 * - the range is longer than `summary.range` allows
 */
export function parseTrendsParams(params: {
  step: string;
  from: string;
  to: string;
}): Result<SummaryRange, z.ZodError> {
  const parsed = TrendsParams.safeParse(params);

  return parsed.success ? ok(parsed.data) : err(parsed.error);
}

/** Returns a weekly range over the 90 nights that end on `last`, the last imported night. */
export function defaultRange(last: Temporal.PlainDate): SummaryRange {
  return { step: SummaryStep.Week, from: last.subtract({ days: DEFAULT_NIGHTS - 1 }), to: last };
}
