import type { QueryResult } from "@airway/contract/api/query";
import { EventType } from "@airway/contract/derived/values";
import type { NightRange } from "@airway/contract/api/summary";
import { heatmapSpec, type HeatmapEvents } from "@airway/contract/query/heatmap";
import { toExploreUrl } from "@airway/contract/query/link";
import { hourLabel } from "../charts/axes.ts";
import type { HeatmapRamp } from "../charts/theme.ts";
import { shortNightLabel } from "../lib/format.ts";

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

/** Counts of this many events or more share the ramp's top color. */
export const TOP_BUCKET = 4;

// The builder returns at most 10,000 series rows to the web app, and a night has up to 24 rows.
const MAX_NIGHTS = 365;

/**
 * Returns the nights that the heatmap covers on a page that shows `range`. It returns `range`
 * itself, or the latest 365 nights of a longer range, so the builder's result always includes
 * every row of those nights.
 */
export function heatmapRange(range: NightRange): NightRange {
  const from = range.to.subtract({ days: MAX_NIGHTS - 1 });

  return Temporal.PlainDate.compare(from, range.from) > 0 ? { from, to: range.to } : range;
}

const HOURS_PER_DAY = 24;
// A night runs from noon to noon, so position 0 is 12:00 and position 23 is 11:00.
const NOON = 12;
// The heatmap always shows 21:00 (position 9) through 08:00 (position 20), the hours of a usual night.
const FIRST_POSITION = 9;
const LAST_POSITION = 20;
const position = (hour: number): number => (hour + NOON) % HOURS_PER_DAY;

/**
 * Resolves to one heatmap cell: the hour and the night as category values, the count, and the
 * ramp bucket from 0 to `TOP_BUCKET`.
 */
export type HeatmapCell = [hour: string, night: string, count: number, bucket: number];

/**
 * Resolves to a heatmap's grid.
 *
 * - `range` is the first and last night.
 * - `nights` lists every night in the range, one row each.
 * - `hours` lists the columns in night order.
 * - `cells` has a cell for every hour of every imported night.
 * - `peak` is the hour with the most events, or null when the range has no events.
 */
export type HeatmapGrid = {
  range: { from: Temporal.PlainDate; to: Temporal.PlainDate };
  nights: Temporal.PlainDate[];
  hours: number[];
  cells: HeatmapCell[];
  peak: number | null;
};

/**
 * Builds the heatmap's grid from the result of `heatmapSpec` and the nights that airway imported.
 * The result leaves out nights with no events, so an imported night that's missing from the result
 * has a count of 0 in every hour. A night that wasn't imported has no cells, and the chart leaves
 * its row blank. The columns run from 21:00 to 08:00 and widen to include every hour that has
 * events.
 */
export function heatmapCells(
  result: QueryResult,
  importedNights: Temporal.PlainDate[],
): HeatmapGrid {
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

  const positions = [...totals.keys()].map(position);
  const first = Math.min(FIRST_POSITION, ...positions);
  const last = Math.max(LAST_POSITION, ...positions);
  const hours = Array.from(
    { length: last - first + 1 },
    (_, index) => (first + index + NOON) % HOURS_PER_DAY,
  );

  const nights: Temporal.PlainDate[] = [];

  for (
    let night = result.nights.from;
    Temporal.PlainDate.compare(night, result.nights.to) <= 0;
    night = night.add({ days: 1 })
  ) {
    nights.push(night);
  }

  const imported = new Set(importedNights.map(String));
  const cells = nights
    .filter((night) => imported.has(night.toString()))
    .flatMap((night) =>
      hours.map((hour): HeatmapCell => {
        const count = counts.get(`${night.toString()} ${String(hour)}`) ?? 0;

        return [String(hour), night.toString(), count, Math.min(count, TOP_BUCKET)];
      }),
    );

  // Ties go to the earliest hour of the night.
  let peak: number | null = null;

  for (const hour of hours) {
    if ((totals.get(hour) ?? 0) > (peak === null ? 0 : (totals.get(peak) ?? 0))) {
      peak = hour;
    }
  }

  return { range: result.nights, nights, hours, cells, peak };
}

/**
 * Returns the sentence that screen readers read for the heatmap, such as "All AHI events per hour
 * of night, one row per night, Sep 7 to Dec 1. The peak hour is 03:00. Nights with no data are
 * blank." The sentence includes the events, the range, and the peak hour.
 */
export function heatmapDescription(label: string, { range, peak }: HeatmapGrid): string {
  const nights = `${shortNightLabel(range.from)} to ${shortNightLabel(range.to)}`;
  const peakText = peak === null ? "No events." : `The peak hour is ${hourLabel(peak)}.`;

  return `${label} per hour of night, one row per night, ${nights}. ${peakText} Nights with no data are blank.`;
}

/** Returns the explorer link for the heatmap's spec, so the tile opens the same query. */
export function heatmapHref(events: HeatmapEvents, range: NightRange): string {
  // The spec is far shorter than `LINK_LIMIT`, so the fallback never shows.
  return toExploreUrl(heatmapSpec(events, range)).unwrapOr("/explore");
}
