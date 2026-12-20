// Reads the figures for the trends page and the `summarize_nights` tool. docs/trends.md describes them.
import {
  dataDeadline,
  dataMissing,
  lastNightKey,
  type DataMissingHome,
} from "@airway/contract/api/last-night";
import {
  SummaryStep,
  trendsLink,
  type LastNightSummary,
  type MetricValues,
  type NightRange,
  type RangeSummary,
  type SettingChange,
  type SamplePercentiles,
  type SummaryBucket,
  type SummaryRange,
} from "@airway/contract/api/summary";
import type { Cell } from "@airway/contract/api/query";
import { SIGNAL_PERCENTILES, SIGNAL_ROWS } from "@airway/contract/derived/percentiles";
import { PercentileSignal } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { samples } from "@airway/contract/registry/samples";
import { toDisplay, type ColumnUnit } from "@airway/contract/registry/units";
import type { ResultAsync } from "neverthrow";
import {
  ATTR_AIRWAY_SUMMARY_BUCKETS,
  ATTR_AIRWAY_SUMMARY_CHANGES,
  ATTR_AIRWAY_SUMMARY_NIGHTS,
  ATTR_AIRWAY_SUMMARY_POOL,
  ATTR_AIRWAY_SUMMARY_RECOMPUTED,
  ATTR_AIRWAY_SUMMARY_STATUS,
  ATTR_AIRWAY_SUMMARY_STEP,
} from "../attributes.ts";
import type { QueryRunner, RunError } from "../query/run.ts";
import { storedUnit } from "@airway/edf/columns";
import { inSpanAsync } from "../telemetry.ts";
import { groupNights, startOf, type NightBucket } from "./buckets.ts";
import { combine, NIGHTS_METRICS } from "./combine.ts";

const NIGHTS = `
select night, ${NIGHTS_METRICS.map(({ name }) => name).join(", ")}
from derived.nights
where night between $1::date and $2::date`;

const USED_DAYS = `
select day from derived.daily_usage
where day between $1::date and $2::date and usage > 0`;

const STORED_PERCENTILES = `
select period_start, signal, p50, p95
from derived.period_percentiles
where period = $1 and period_start between $2::date and $3::date`;

// Computes the percentiles of each cut bucket from the samples of its nights in the range. The
// lateral subquery lets Postgres read each bucket's samples through the index on night.
const CUT_PERCENTILES = `
select cut.start, percentiles.*
from unnest($1::date[], $2::date[], $3::date[]) as cut (start, first, last)
cross join lateral (
  select ${SIGNAL_PERCENTILES}
  from derived.samples
  where samples.night between cut.first and cut.last
) as by_cut
${SIGNAL_ROWS}`;

const LAST_NIGHT = `
select arrived_at, ${NIGHTS_METRICS.map(({ name }) => name).join(", ")}
from derived.nights
where night = $1::date`;

const LAST_NIGHT_USAGE = `select usage from derived.daily_usage where day = $1::date`;

const SETTINGS_CHANGES = `
select night, setting, old_value, new_value
from derived.settings_changes
where night between $1::date and $2::date
order by night, setting`;

/** Holds one night's metrics in stored units. */
export type NightValues = { night: Temporal.PlainDate; values: MetricValues };

/** Holds one signal's sample percentiles for the bucket that starts on `start`, in stored units. */
export type PercentileRow = {
  start: Temporal.PlainDate;
  signal: PercentileSignal;
  p50: number | null;
  p95: number | null;
};

/** Holds the rows that `toBuckets` assembles into buckets. */
export type SummaryRows = {
  nights: readonly NightValues[];
  usedDays: readonly Temporal.PlainDate[];
  /** `stored` has ingest's percentiles for whole weeks or months. */
  stored: readonly PercentileRow[];
  /** `cut` has the percentiles computed for the buckets that the range cuts. */
  cut: readonly PercentileRow[];
};

const number = (cell: Cell | undefined): number | null => (typeof cell === "number" ? cell : null);

// Maps the cells after a statement's leading columns, in order, to the metrics of the `nights` table.
const metricValues = (cells: readonly Cell[]): MetricValues =>
  Object.fromEntries(NIGHTS_METRICS.map(({ name }, index) => [name, number(cells[index])]));

const toNightValues = (rows: readonly Cell[][]): NightValues[] =>
  rows.flatMap(([night, ...cells]) =>
    night instanceof Temporal.PlainDate
      ? [
          {
            night,
            values: metricValues(cells),
          },
        ]
      : [],
  );

const toPercentileRows = (rows: readonly Cell[][]): PercentileRow[] =>
  rows.flatMap(([start, signal, p50, p95]) =>
    start instanceof Temporal.PlainDate &&
    typeof signal === "string" &&
    isOneOf(valuesOf(PercentileSignal), signal)
      ? [{ start, signal, p50: number(p50), p95: number(p95) }]
      : [],
  );

/** Returns the unit that a nights metric or a samples column is stored in. */
export function storedUnitOf(dataset: "nights" | "samples", name: string): ColumnUnit | undefined {
  const column = (dataset === "nights" ? NIGHTS_METRICS : samples.columns).find(
    (candidate) => candidate.name === name,
  );

  return column === undefined ? undefined : storedUnit(dataset, column);
}

const display = (
  value: number | null,
  dataset: "nights" | "samples",
  name: string,
): number | null => {
  const stored = storedUnitOf(dataset, name);

  return value === null || stored === undefined ? value : toDisplay(value, stored);
};

/** Converts a night's or a bucket's metrics from stored units to display units. */
export const toDisplayValues = (values: MetricValues): MetricValues =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, display(value, "nights", name)]),
  );

function groupBy<Row>(
  rows: readonly Row[],
  start: (row: Row) => Temporal.PlainDate,
): Map<string, Row[]> {
  return Map.groupBy(rows, (row) => start(row).toString());
}

function samplePercentiles(rows: readonly PercentileRow[]): SamplePercentiles {
  const bySignal = new Map(rows.map((row) => [row.signal, row]));
  const one = (signal: PercentileSignal): SamplePercentiles[PercentileSignal] => ({
    p50: display(bySignal.get(signal)?.p50 ?? null, "samples", signal),
    p95: display(bySignal.get(signal)?.p95 ?? null, "samples", signal),
  });

  return {
    [PercentileSignal.Leak]: one(PercentileSignal.Leak),
    [PercentileSignal.MaskPressure]: one(PercentileSignal.MaskPressure),
  };
}

/**
 * Builds one `SummaryBucket` per entry of `buckets` from the rows of its nights. It combines a
 * bucket's `nights` rows with `combine` and converts the result to display units. A whole week or
 * month uses ingest's sample percentiles, and a cut one uses the percentiles computed for its
 * nights in the range. A `night` bucket sets `samplePercentiles` to null.
 */
export function toBuckets(
  buckets: readonly NightBucket[],
  step: SummaryStep,
  { nights, usedDays, stored, cut }: SummaryRows,
): SummaryBucket[] {
  const nightsOf = groupBy(nights, ({ night }) => startOf(night, step));
  const usedOf = groupBy(usedDays, (day) => startOf(day, step));
  const storedOf = groupBy(stored, ({ start }) => start);
  const cutOf = groupBy(cut, ({ start }) => start);

  return buckets.map((bucket): SummaryBucket => {
    const key = bucket.start.toString();
    const rows = nightsOf.get(key) ?? [];

    return {
      start: bucket.start,
      nights: bucket.from.until(bucket.to).days + 1,
      usedNights: usedOf.get(key)?.length ?? 0,
      summarizedNights: rows.length,
      values: toDisplayValues(combine(rows.map(({ values }) => values))),
      samplePercentiles:
        step === SummaryStep.Night
          ? null
          : samplePercentiles((bucket.whole ? storedOf : cutOf).get(key) ?? []),
    };
  });
}

/** Holds last night's `nights` row, with its metrics in stored units. */
export type ArrivedNight = { arrivedAt: Temporal.Instant; values: MetricValues };

/** Holds the rows that `toLastNight` reads. A missing row is undefined. */
export type LastNightRows = {
  night: Temporal.PlainDate;
  arrived: ArrivedNight | undefined;
  strDay: { usage: number } | undefined;
};

/**
 * Builds last night's summary. `arrived` is the night's `nights` row, which exists once the
 * night's DATALOG folder is imported. When `arrived` is undefined, `dataMissing` decides the status from `strDay`,
 * the night's `daily_usage` row. A `pending` or `missing` night includes the deadline.
 */
export function toLastNight(
  { night, arrived, strDay }: LastNightRows,
  now: Temporal.Instant,
  home: DataMissingHome,
): LastNightSummary {
  if (arrived !== undefined) {
    return {
      night,
      status: "arrived",
      arrivedAt: arrived.arrivedAt,
      values: toDisplayValues(arrived.values),
    };
  }

  const status = dataMissing(strDay, false, now, home);

  return status === "unused"
    ? { night, status }
    : { night, status, deadline: dataDeadline(night, home) };
}

/** Holds what a `SummaryService` reads besides the database. */
export type SummaryOptions = {
  /** Links to the trends page start with `publicUrl`. */
  publicUrl: URL;
  clock: () => Temporal.Instant;
  home: DataMissingHome;
};

export class SummaryService {
  private readonly publicUrl: URL;
  private readonly clock: () => Temporal.Instant;
  private readonly home: DataMissingHome;

  constructor(
    private readonly runner: QueryRunner,
    { publicUrl, clock, home }: SummaryOptions,
  ) {
    this.publicUrl = publicUrl;
    this.clock = clock;
    this.home = home;
  }

  /** Returns last night's status, and the night's values once its data has arrived. */
  lastNight(signal: AbortSignal): ResultAsync<LastNightSummary, RunError> {
    return inSpanAsync("summary.lastNight", (span) => {
      const now = this.clock();
      const night = lastNightKey(now, this.home.zone);
      const values = [night.toString()];

      return this.runner
        .run(
          [
            { text: LAST_NIGHT, values },
            { text: LAST_NIGHT_USAGE, values },
          ],
          signal,
        )
        .map(([nights, usage]) => {
          const [arrivedAt, ...cells] = nights.rows[0] ?? [];
          const used = number(usage.rows[0]?.[0]);

          const summary = toLastNight(
            {
              night,
              arrived:
                arrivedAt instanceof Temporal.Instant
                  ? { arrivedAt, values: metricValues(cells) }
                  : undefined,
              strDay: used === null ? undefined : { usage: used },
            },
            now,
            this.home,
          );

          span.setAttribute(ATTR_AIRWAY_SUMMARY_STATUS, summary.status);

          return summary;
        });
    });
  }

  /** Lists the machine settings that changed on the nights of the range, in the device's units. */
  settingsChanges(
    { from, to }: NightRange,
    signal: AbortSignal,
  ): ResultAsync<SettingChange[], RunError> {
    return inSpanAsync("summary.settingsChanges", (span) =>
      this.runner
        .run([{ text: SETTINGS_CHANGES, values: [from.toString(), to.toString()] }], signal)
        .map(([{ rows }]) => {
          const changes = rows.flatMap(([night, setting, oldValue, newValue]): SettingChange[] =>
            night instanceof Temporal.PlainDate && typeof setting === "string"
              ? [{ night, setting, oldValue: number(oldValue), newValue: number(newValue) }]
              : [],
          );

          span.setAttribute(ATTR_AIRWAY_SUMMARY_CHANGES, changes.length);

          return changes;
        }),
    );
  }

  /**
   * Returns a bucket for every night, week, or month of the range. The statements run in one
   * transaction, so they all read the same snapshot even if an import finishes during the call.
   */
  range(range: SummaryRange, signal: AbortSignal): ResultAsync<RangeSummary, RunError> {
    return inSpanAsync("summary.range", (span) => {
      const { from, to, step } = range;
      const buckets = groupNights(range);
      const cutBuckets = step === SummaryStep.Night ? [] : buckets.filter(({ whole }) => !whole);
      const dates = (pick: (bucket: NightBucket) => Temporal.PlainDate): string[] =>
        cutBuckets.map((bucket) => pick(bucket).toString());
      const bounds = [from.toString(), to.toString()];

      span.setAttributes({
        [ATTR_AIRWAY_SUMMARY_POOL]: this.runner.pool,
        [ATTR_AIRWAY_SUMMARY_STEP]: step,
        [ATTR_AIRWAY_SUMMARY_NIGHTS]: from.until(to).days + 1,
        [ATTR_AIRWAY_SUMMARY_BUCKETS]: buckets.length,
        [ATTR_AIRWAY_SUMMARY_RECOMPUTED]: cutBuckets.length,
      });

      return this.runner
        .run(
          [
            { text: NIGHTS, values: bounds },
            { text: USED_DAYS, values: bounds },
            {
              text: STORED_PERCENTILES,
              values: [step, startOf(from, step).toString(), to.toString()],
            },
            {
              text: CUT_PERCENTILES,
              values: [
                dates(({ start }) => start),
                dates((bucket) => bucket.from),
                dates((bucket) => bucket.to),
              ],
            },
          ],
          signal,
        )
        .map(([nights, usedDays, stored, cut]): RangeSummary => ({
          ...range,
          buckets: toBuckets(buckets, step, {
            nights: toNightValues(nights.rows),
            usedDays: usedDays.rows.flatMap(([day]) =>
              day instanceof Temporal.PlainDate ? [day] : [],
            ),
            stored: toPercentileRows(stored.rows),
            cut: toPercentileRows(cut.rows),
          }),
          link: new URL(trendsLink(range), this.publicUrl).href,
        }));
    });
  }
}
