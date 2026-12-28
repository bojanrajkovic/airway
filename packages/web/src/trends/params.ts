import type { AppStatus } from "@airway/contract/api/status";
import { SummaryRange, SummaryStep, type NightRange } from "@airway/contract/api/summary";
import { PlainDateString } from "@airway/contract/dates";
import { AHI_EVENT_TYPES, type HeatmapEvents } from "@airway/contract/query/heatmap";
import { z } from "zod";

// The path stores dates as text, so `PlainDateString` converts them to PlainDates before
// `SummaryRange` checks the range.
const TrendsParams = z
  .object({ step: z.string(), from: PlainDateString, to: PlainDateString })
  .pipe(SummaryRange);

// The trends page opens on about three months of nights, grouped by week.
const DEFAULT_NIGHTS = 90;
// When a night is outside the page's range, the charts switch to that night and this many nights on
// each side.
const NIGHTS_AROUND = 3;

/**
 * Parses the trends route's `step`, `from`, and `to` path params into a `SummaryRange`. The parse
 * fails when:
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
}): z.ZodSafeParseResult<SummaryRange> {
  return TrendsParams.safeParse(params);
}

/** Returns a weekly range over the 90 nights that end on `last`, the last imported night. */
export function getDefaultRange(last: Temporal.PlainDate): SummaryRange {
  return { step: SummaryStep.Week, from: last.subtract({ days: DEFAULT_NIGHTS - 1 }), to: last };
}

/** Resolves to the first and last imported nights. */
export type Imported = NonNullable<AppStatus["nights"]>;

const isWithin = (night: Temporal.PlainDate, { from, to }: NightRange): boolean =>
  Temporal.PlainDate.compare(night, from) >= 0 && Temporal.PlainDate.compare(night, to) <= 0;

/**
 * Returns a night-step range over the seven nights around `night`. `last` is the last imported
 * night. The range never extends past `last`, unless `night` itself is after `last`. In that case,
 * the range ends on `night`.
 */
export function getRangeAroundNight(
  night: Temporal.PlainDate,
  last: Temporal.PlainDate,
): SummaryRange {
  const after = night.add({ days: NIGHTS_AROUND });
  const end = Temporal.PlainDate.compare(night, last) > 0 ? night : last;
  const to = Temporal.PlainDate.compare(after, end) < 0 ? after : end;

  return { step: SummaryStep.Night, from: to.subtract({ days: 2 * NIGHTS_AROUND }), to };
}

/**
 * Returns `range` when it includes `night`. Otherwise, returns the seven nights around `night`.
 * `last` is the last imported night. When `night` is after `last`, the function checks whether
 * `range` includes `last` instead, so the charts stay the same until last night's files arrive.
 */
export function getRangeWith(
  night: Temporal.PlainDate,
  range: SummaryRange,
  last: Temporal.PlainDate,
): SummaryRange {
  const drawn = Temporal.PlainDate.compare(night, last) > 0 ? last : night;

  return isWithin(drawn, range) ? range : getRangeAroundNight(night, last);
}

/** Resolves to what the trends page shows. A null `night` means last night. */
export type TrendsState = {
  range: SummaryRange;
  events: HeatmapEvents;
  night: Temporal.PlainDate | null;
};

/** Resolves to the link options that `buildTrendsTarget` returns. */
type TrendsTarget = {
  to: "/trends/$step/$from/$to";
  params: { step: string; from: string; to: string };
  search: { events: HeatmapEvents; night?: string };
  mask?: { to: "/night/$night"; params: { night: string } };
};

/**
 * Returns the options for a link or navigation to the trends page. When `night` isn't null, the
 * options mask the address as `/night/<date>`.
 */
export function buildTrendsTarget({ range, events, night }: TrendsState): TrendsTarget {
  const target = {
    to: "/trends/$step/$from/$to",
    params: { step: range.step, from: range.from.toString(), to: range.to.toString() },
  } as const;

  if (night === null) {
    return { ...target, search: { events } };
  }

  const date = night.toString();

  return {
    ...target,
    search: { events, night: date },
    mask: { to: "/night/$night", params: { night: date } },
  };
}

/**
 * Parses the trends route's search params. `events` is the heatmap's event type. A missing or
 * unknown `events` becomes `all`, so an old or mistyped link still opens the page. `night` is the
 * picked night, as an ISO date. When it's missing or isn't a date, the page shows last night.
 */
export const TrendsSearch = z.object({
  events: z
    .enum(["all", ...AHI_EVENT_TYPES])
    .catch("all")
    .default("all"),
  night: z.iso.date().optional().catch(undefined),
});
