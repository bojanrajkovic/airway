// Reads the figures for the trends page and the `summarize_nights` tool. docs/trends.md describes them.
import {
  SummaryStep,
  trendsLink,
  type MetricValues,
  type RangeSummary,
  type SamplePercentiles,
  type SummaryBucket,
  type SummaryRange,
} from "@airway/contract/api/summary";
import type { Cell } from "@airway/contract/api/query";
import { P50_P95, SIGNAL_VALUES } from "@airway/contract/derived/percentiles";
import { PercentileSignal } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { samples } from "@airway/contract/registry/samples";
import { toDisplay } from "@airway/contract/registry/units";
import type { ResultAsync } from "neverthrow";
import type { QueryRunner, RunError } from "../query/run.ts";
import { storedUnit } from "../query/units.ts";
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
  select signal, ${P50_P95}
  from derived.samples
  cross join lateral (values ${SIGNAL_VALUES}) as signals (signal, value)
  where samples.night between cut.first and cut.last and value is not null
  group by signal
) as percentiles`;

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

const toNightValues = (rows: readonly Cell[][]): NightValues[] =>
  rows.flatMap(([night, ...cells]) =>
    night instanceof Temporal.PlainDate
      ? [
          {
            night,
            values: Object.fromEntries(
              NIGHTS_METRICS.map(({ name }, index) => [name, number(cells[index])]),
            ),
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

const display = (value: number | null, dataset: string, name: string): number | null => {
  const column = (dataset === "nights" ? NIGHTS_METRICS : samples.columns).find(
    (candidate) => candidate.name === name,
  );
  const stored = column === undefined ? undefined : storedUnit(dataset, column);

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

export class SummaryService {
  readonly #runner: QueryRunner;
  readonly #publicUrl: URL;

  constructor(runner: QueryRunner, publicUrl: URL) {
    this.#runner = runner;
    this.#publicUrl = publicUrl;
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
        "airway.summary.pool": this.#runner.pool,
        "airway.summary.step": step,
        "airway.summary.nights": from.until(to).days + 1,
        "airway.summary.buckets": buckets.length,
        "airway.summary.recomputed": cutBuckets.length,
      });

      return this.#runner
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
          link: new URL(trendsLink(range), this.#publicUrl).href,
        }));
    });
  }
}
