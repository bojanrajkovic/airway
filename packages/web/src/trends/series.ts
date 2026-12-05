import { SummaryStep, type RangeSummary, type SummaryBucket } from "@airway/contract/api/summary";
import type { PercentileSignal } from "@airway/contract/derived/values";
import { Combine, type NightsMetric } from "@airway/contract/registry/define";
import { displayUnit, type ColumnUnit } from "@airway/contract/registry/units";
import { COLUMN_UNITS } from "@airway/edf/columns";
import type { TimeAxis } from "../charts/axes.ts";
import type { Marker } from "../charts/markers.ts";
import { formatDuration, formatNumber, shortNightLabel } from "../lib/format.ts";

const SECONDS_PER_MINUTE = 60;
// STR.edf writes minutes as `min.`, and the registry writes them as `min`.
const MINUTES = new Set(["min", "min."]);
const MINUTES_PER_HOUR = 60;

/** Returns whether `unit` is minutes, which tiles show as hours and minutes. */
export const isMinutes = (unit: ColumnUnit): boolean => MINUTES.has(unit.unit);

/**
 * Maps each way of combining nights to the label that a week or month tile shows after its title,
 * such as "AHI · events ÷ hours". Adding a `Combine` member without a label is a compile error.
 */
export const COMBINE_LABELS: Record<Combine, string> = {
  [Combine.Rate]: "events ÷ hours",
  [Combine.Median]: "median of nightly",
  [Combine.Max]: "highest night",
  [Combine.Mean]: "mean per night",
};

/** Returns the label for how `metric` combines nights at `step`, or null at the night step. */
export function combineLabel(metric: NightsMetric, step: SummaryStep): string | null {
  return step === SummaryStep.Night ? null : COMBINE_LABELS[metric.combine];
}

/**
 * Returns the unit and rounding that a tile uses to write `metric`'s values at `step`.
 *
 * - For a machine signal, it converts the signal's `COLUMN_UNITS` entry in `@airway/edf` with
 *   `displayUnit`.
 * - For a computed metric, it returns the registry's unit.
 * - For a count, such as sessions, it returns an empty unit, because the tile's title says what
 *   the count measures. A night's count has 0 decimals, and the mean of a count over a week or
 *   month has 1.
 */
export function nightsUnit(metric: NightsMetric, step: SummaryStep): ColumnUnit {
  if (metric.unit !== "from_header") {
    // The registry sets 0 decimals for a count and at least 1 for every other computed unit.
    if (metric.unit.decimals > 0) {
      return metric.unit;
    }

    const mean = step !== SummaryStep.Night && metric.combine === Combine.Mean;

    return { unit: "", decimals: mean ? 1 : 0 };
  }

  const stored = COLUMN_UNITS.find(
    ({ dataset, column_name }) => dataset === "nights" && column_name === metric.name,
  );

  // shortcut: a tile for a signal missing from COLUMN_UNITS shows its values without a unit.
  // series.test.ts checks the tiles' metrics, so add a case there for each new tile.
  return stored === undefined ? { unit: "", decimals: 1 } : displayUnit(stored);
}

/** Resolves to a measure's number and unit as separate strings, which a tile styles differently. */
export type MeasureParts = { value: string; unit: string };

/**
 * Returns `value` in `unit` as text, split into the number and the unit. A value in minutes becomes
 * hours and minutes, such as `7h 12m`, with an empty unit. Any other value is rounded to the unit's
 * decimals. A null value becomes an en dash.
 */
export function measureParts(value: number | null, unit: ColumnUnit): MeasureParts {
  if (value === null) {
    return { value: "–", unit: "" };
  }

  return isMinutes(unit)
    ? { value: formatDuration(value * SECONDS_PER_MINUTE), unit: "" }
    : { value: formatNumber(value, unit.decimals), unit: unit.unit };
}

/** Returns `value` in `unit` as one string, such as `14.2 L/min` or `7h 12m`. */
export function measure(value: number | null, unit: ColumnUnit): string {
  const parts = measureParts(value, unit);

  return parts.unit === "" ? parts.value : `${parts.value} ${parts.unit}`;
}

const HOURS: ColumnUnit = { unit: "h", decimals: 1 };

/** Resolves to a line's values and unit as the chart draws them. */
export type ChartLine = { data: (number | null)[]; unit: ColumnUnit };

/**
 * Returns a line's values and unit for the chart. Minutes become hours, so the y axis and the
 * tooltip show `7.2 h` instead of `432 min`.
 */
export function chartValues(values: (number | null)[], unit: ColumnUnit): ChartLine {
  return isMinutes(unit)
    ? {
        data: values.map((value) => (value === null ? null : value / MINUTES_PER_HOUR)),
        unit: HOURS,
      }
    : { data: values, unit };
}

/** Returns the chart's night axis for `summary`, with one category per bucket. */
export function nightAxis(summary: RangeSummary, markers: Marker[]): TimeAxis {
  return {
    kind: "night",
    step: summary.step,
    buckets: summary.buckets.map(({ start }) => start),
    markers,
  };
}

/**
 * Calls `read` on each bucket of `summary` and returns the values in bucket order. A bucket without
 * summarized nights becomes null, so the chart line breaks there instead of dropping to 0.
 */
export function bucketValues(
  summary: RangeSummary,
  read: (bucket: SummaryBucket) => number | null,
): (number | null)[] {
  return summary.buckets.map((bucket) => (bucket.summarizedNights === 0 ? null : read(bucket)));
}

/**
 * Resolves to the function that `tileDescription` formats each value with, and the markers that
 * the tile's chart draws.
 */
export type DescriptionOptions = { format: (value: number) => string; markers: Marker[] };

/**
 * Returns the sentences that describe a tile's chart to screen readers. They state the title, the
 * step and range, the latest bucket's value, the lowest and highest values, and the number of
 * note and settings-change markers, such as "AHI by week, Sep 2 to Sep 29. Latest 2.4. Low 2.1,
 * high 3.4. 1 note, 2 settings changes."
 */
export function tileDescription(
  title: string,
  summary: RangeSummary,
  values: (number | null)[],
  { format, markers }: DescriptionOptions,
): string {
  const range = `${title} by ${summary.step}, ${shortNightLabel(summary.from)} to ${shortNightLabel(summary.to)}.`;
  const present = values.filter((value) => value !== null);
  const counts = markerCounts(markers);

  if (present.length === 0) {
    return `${range} No data.${counts}`;
  }

  const latest = values.at(-1) ?? null;
  const latestText =
    latest === null ? `The latest ${summary.step} has no data.` : `Latest ${format(latest)}.`;

  return `${range} ${latestText} Low ${format(Math.min(...present))}, high ${format(Math.max(...present))}.${counts}`;
}

const MARKER_NAMES: [Marker["kind"], string, string][] = [
  ["note", "note", "notes"],
  ["settings", "settings change", "settings changes"],
];

/**
 * Returns the number of note and settings-change markers as a sentence with a leading space, such
 * as " 1 note, 2 settings changes.". It skips a kind with zero markers and returns "" when `markers` is empty.
 */
function markerCounts(markers: Marker[]): string {
  const counts = MARKER_NAMES.flatMap(([kind, one, many]) => {
    const count = markers.filter((marker) => marker.kind === kind).length;

    return count === 0 ? [] : [`${String(count)} ${count === 1 ? one : many}`];
  });

  return counts.length === 0 ? "" : ` ${counts.join(", ")}.`;
}

/**
 * Resolves to a percentile tile's lines. `machine` is the machine's value per bucket. `samples` is
 * the P95 of each bucket's 2 s samples, or null at the night step.
 */
export type PercentileLines = { machine: (number | null)[]; samples: (number | null)[] | null };

/**
 * Returns the lines of a percentile tile, such as leak P95. At the night step, the machine's line
 * is the nightly value. At the week and month steps, it's the median of the nightly values, and
 * the function also returns a line for the P95 of each bucket's 2 s `signal` samples.
 */
export function percentileLines(
  summary: RangeSummary,
  metric: NightsMetric,
  signal: PercentileSignal,
): PercentileLines {
  return {
    machine: bucketValues(summary, (bucket) => bucket.values[metric.name] ?? null),
    samples:
      summary.step === SummaryStep.Night
        ? null
        : bucketValues(summary, (bucket) => bucket.samplePercentiles?.[signal].p95 ?? null),
  };
}
