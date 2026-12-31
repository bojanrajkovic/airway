import type { QueryResult } from "@airway/contract/api/query";
import { EventType } from "@airway/contract/derived/values";
import {
  BUCKET_LABELS,
  SummaryStep,
  type RangeSummary,
  type SummaryRange,
} from "@airway/contract/api/summary";
import type { WaveformRange } from "@airway/contract/api/waveform";
import { getNightStart } from "@airway/contract/clock";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import { formatHourLabel, getLastNight } from "../charts/axes.ts";
import type { HeatmapRamp } from "../charts/theme.ts";
import { formatDateLabel } from "../lib/format.ts";

/** Lists the event-type picker's choices in the picker's order. */
export const HEATMAP_CHOICES: HeatmapEvents[] = [
  "all",
  EventType.ObstructiveApnea,
  EventType.CentralApnea,
  EventType.Hypopnea,
  EventType.UnclassifiedApnea,
];

/** Maps each choice of the event-type picker to its label. */
export const EVENT_LABELS: Record<HeatmapEvents, string> = {
  all: "All AHI events",
  [EventType.ObstructiveApnea]: "Obstructive apnea",
  [EventType.CentralApnea]: "Central apnea",
  [EventType.Hypopnea]: "Hypopnea",
  [EventType.UnclassifiedApnea]: "Unclassified apnea",
};

/** Maps each choice of the event-type picker to the name of its color ramp. */
export const EVENT_RAMPS: Record<HeatmapEvents, HeatmapRamp> = {
  all: "all",
  [EventType.ObstructiveApnea]: "obstructive",
  [EventType.CentralApnea]: "central",
  [EventType.Hypopnea]: "hypopnea",
  [EventType.UnclassifiedApnea]: "unclassified",
};

/** A cell with this many events or more has the ramp's darkest color. */
export const TOP_COUNT = 4;

// The builder returns at most 10,000 series rows to the web app, and a night has up to 24 rows.
const MAX_NIGHTS = 365;

/**
 * Returns the range that the heatmap covers on a page that shows `range`. At the night step, the
 * heatmap covers at most the latest 365 nights of `range`, so the builder's result always includes
 * every row of those nights. At the week and month steps, the heatmap covers all of `range`. At the
 * week step, the result can exceed the builder's limit when the range is longer than about eight
 * years and nearly every hour of the day has events.
 */
export function getHeatmapRange(range: SummaryRange): SummaryRange {
  if (range.step !== SummaryStep.Night) {
    return range;
  }

  const from = range.to.subtract({ days: MAX_NIGHTS - 1 });

  return Temporal.PlainDate.compare(from, range.from) > 0 ? { ...range, from } : range;
}

const HOURS_PER_DAY = 24;
// A night runs from noon to noon, so position 0 is 12:00 and position 23 is 11:00.
const NOON = 12;
// The heatmap always shows 21:00 (position 9) through 08:00 (position 20), the hours of a usual night.
const FIRST_POSITION = 9;
const LAST_POSITION = 20;
const getPosition = (hour: number): number => (hour + NOON) % HOURS_PER_DAY;

/**
 * Resolves to one heatmap cell: the hour and the row's first night as category values, and the
 * mean number of events per night. In a one-night row, the mean is the night's count.
 */
type HeatmapCell = [hour: string, start: string, mean: number];

/**
 * Resolves to a heatmap's grid.
 *
 * - `range` has the heatmap's first night, last night, and step.
 * - `rows` lists the first night of each row.
 * - `hours` lists the columns in night order.
 * - `cells` has one cell per hour for each row where at least one night has detail files.
 * - `peak` is the hour with the most events, or null when the range has no events.
 */
type HeatmapGrid = {
  range: SummaryRange;
  rows: Temporal.PlainDate[];
  hours: number[];
  cells: HeatmapCell[];
  peak: number | null;
};

/**
 * Builds the heatmap's grid from the result of the `buildHeatmapSpec` query and the page's summary.
 * Each bucket in the summary is one row. A cell's value is the number of events in that hour,
 * divided by the number of nights in the bucket that have detail files. The query result leaves out
 * buckets with no events, so when a bucket has detail files but isn't in the result, all its cells
 * are 0. When none of a bucket's nights have detail files, the bucket has no cells, and the chart
 * leaves that row blank. The columns run from 21:00 to 08:00 and widen to include every hour that
 * has events.
 */
export function buildHeatmapCells(result: QueryResult, summary: RangeSummary): HeatmapGrid {
  const hourOfGroup = new Map(
    result.groups.flatMap(({ rank, breakdowns: [hour] }) =>
      typeof hour === "number" ? [[rank, hour] as const] : [],
    ),
  );
  const counts = new Map<string, number>();
  const totals = new Map<number, number>();

  for (const { bucket, group, values } of result.series?.rows ?? []) {
    const hour = hourOfGroup.get(group);
    const [count] = values;

    if (hour !== undefined && typeof count === "number") {
      counts.set(`${bucket.toString()} ${String(hour)}`, count);
      totals.set(hour, (totals.get(hour) ?? 0) + count);
    }
  }

  const positions = [...totals.keys()].map(getPosition);
  const first = Math.min(FIRST_POSITION, ...positions);
  const last = Math.max(LAST_POSITION, ...positions);
  const hours = Array.from(
    { length: last - first + 1 },
    (_, index) => (first + index + NOON) % HOURS_PER_DAY,
  );

  // `getHeatmapRange` cuts a long range at the night step, so the summary can have more nights than
  // the result does.
  const buckets =
    summary.step === SummaryStep.Night ? summary.buckets.slice(-MAX_NIGHTS) : summary.buckets;
  const cells = buckets
    .filter(({ detailedNights }) => detailedNights > 0)
    .flatMap(({ start, detailedNights }) =>
      hours.map((hour): HeatmapCell => {
        const count = counts.get(`${start.toString()} ${String(hour)}`) ?? 0;

        return [String(hour), start.toString(), count / detailedNights];
      }),
    );

  // Ties go to the earliest hour of the night.
  let peak: number | null = null;

  for (const hour of hours) {
    if ((totals.get(hour) ?? 0) > (peak === null ? 0 : (totals.get(peak) ?? 0))) {
      peak = hour;
    }
  }

  return {
    range: { step: summary.step, ...result.nights },
    rows: buckets.map(({ start }) => start),
    hours,
    cells,
    peak,
  };
}

/**
 * Returns the sentences that screen readers read for the heatmap, such as "All AHI events per hour
 * of night, mean per night, one row per week, Sep 7 to Dec 1. The peak hour is 3:00 AM. Weeks
 * without detail files are blank." The dates have their years when the range covers more than one
 * calendar year.
 */
export function describeHeatmap(label: string, { range, peak }: HeatmapGrid): string {
  const { step, from, to } = range;
  const years = from.year !== to.year;
  const mean = step === SummaryStep.Night ? "" : " mean per night,";
  const dates = `${formatDateLabel(from, years)} to ${formatDateLabel(to, years)}`;
  const peakText = peak === null ? "No events." : `The peak hour is ${formatHourLabel(peak)}.`;

  return `${label} per hour of night,${mean} one row per ${step}, ${dates}. ${peakText} ${BUCKET_LABELS[step]}s without detail files are blank.`;
}

/**
 * Returns the nights of the row that starts on `start`, as a range at the night step. The result
 * includes only the nights in `range`, which is the heatmap's range.
 */
export function getRowRange(start: Temporal.PlainDate, range: SummaryRange): SummaryRange {
  const last = getLastNight(start, range.step);

  return {
    step: SummaryStep.Night,
    from: Temporal.PlainDate.compare(start, range.from) < 0 ? range.from : start,
    to: Temporal.PlainDate.compare(last, range.to) > 0 ? range.to : last,
  };
}

/**
 * Returns the time range in `night` when clocks in `zone` show `hour`. When `hour` is earlier than
 * the night's start time, the range is on the date after `night`. During daylight saving time, a
 * night starts at 13:00, so the hour from noon to 13:00 is on the date after `night`. When clocks
 * fall back, the range includes both hours that show the same time. When clocks spring forward, the
 * range for the skipped hour is the hour before the change.
 */
export function getHourRange(night: Temporal.PlainDate, hour: number, zone: string): WaveformRange {
  const evening = night.toPlainDateTime({ hour });
  const opened =
    Temporal.Instant.compare(
      evening.toZonedDateTime(zone).toInstant(),
      getNightStart(night, zone),
    ) >= 0;
  const start = opened ? evening : evening.add({ days: 1 });

  return {
    night,
    // The default `disambiguation` would move a skipped hour's start forward to the hour's end, so
    // the range would be empty.
    from: start.toZonedDateTime(zone, { disambiguation: "earlier" }).toInstant(),
    to: start.add({ hours: 1 }).toZonedDateTime(zone).toInstant(),
  };
}
