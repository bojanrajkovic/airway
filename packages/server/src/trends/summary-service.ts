// Reads the figures for the trends page and the `summarize_nights` tool. docs/trends.md describes them.
import {
  getDataDeadline,
  getLastNightKey,
  getWaitingStatus,
  type DataMissingHome,
} from "@airway/contract/api/last-night";
import {
  PREVIOUS_NIGHTS,
  SummaryStep,
  buildTrendsLink,
  type MetricValues,
  type NightAdjustment,
  type NightInput,
  type NightRange,
  type NightSummary,
  type RangeSummary,
  type SettingChange,
  type SamplePercentiles,
  type SummaryBucket,
  type SummaryRange,
} from "@airway/contract/api/summary";
import type { Cell } from "@airway/contract/api/query";
import { Adjustment, EventType, PercentileSignal } from "@airway/contract/derived/values";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { getMetricUnit } from "@airway/contract/registry/define";
import { samples } from "@airway/contract/registry/samples";
import { toDisplay, type ColumnUnit } from "@airway/contract/registry/units";
import { SIGNAL_PERCENTILES, SIGNAL_ROWS } from "@airway/derived/percentiles";
import {
  ATTR_AIRWAY_NIGHT,
  ATTR_AIRWAY_SUMMARY_BUCKETS,
  ATTR_AIRWAY_SUMMARY_CHANGES,
  ATTR_AIRWAY_SUMMARY_NIGHTS,
  ATTR_AIRWAY_SUMMARY_RECOMPUTED,
  ATTR_AIRWAY_SUMMARY_STATUS,
  ATTR_AIRWAY_SUMMARY_STEP,
} from "../attributes.ts";
import type { QueryRunner, Ran, RunRefused } from "../db/run.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";
import { groupNights, startOf, type NightBucket } from "./buckets.ts";
import { combine, fillAdjusted, NIGHTS_METRICS } from "./combine.ts";

const NIGHTS = `
select night, has_details, ${NIGHTS_METRICS.map(({ name }) => name).join(", ")}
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

const NIGHT = `
select has_details, ${NIGHTS_METRICS.map(({ name }) => name).join(", ")}
from derived.nights
where night = $1::date`;

const NIGHT_ADJUSTMENTS = `
select adjustment, minutes
from derived.adjustments
where night = $1::date
order by adjustment`;

const NIGHT_EXCLUDED = `
select excluded_by, ts, type, duration
from derived.events
where night = $1::date and excluded_by is not null
order by ts`;

const NIGHT_USAGE = `select usage from derived.daily_usage where day = $1::date`;

const SETTINGS_CHANGES = `
select night, setting, old_value, new_value
from derived.settings_changes
where night between $1::date and $2::date
order by night, setting`;

/** Holds one night's metrics in stored units. */
type NightValues = { night: Temporal.PlainDate; hasDetails: boolean; values: MetricValues };

/** Holds one signal's sample percentiles for the bucket that starts on `start`, in stored units. */
type PercentileRow = {
  start: Temporal.PlainDate;
  signal: PercentileSignal;
  p50: number | null;
  p95: number | null;
};

/** Holds the rows that `toBuckets` assembles into buckets. */
type SummaryRows = {
  nights: readonly NightValues[];
  usedDays: readonly Temporal.PlainDate[];
  /** `stored` has ingest's percentiles for whole weeks or months. */
  stored: readonly PercentileRow[];
  /** `cut` has the percentiles computed for the buckets that the range cuts. */
  cut: readonly PercentileRow[];
};

const toNumber = (cell: Cell | undefined): number | null =>
  typeof cell === "number" ? cell : null;

// Maps the cells after a statement's leading columns, in order, to the metrics of the `nights` table.
const toMetricValues = (cells: readonly Cell[]): MetricValues =>
  Object.fromEntries(NIGHTS_METRICS.map(({ name }, index) => [name, toNumber(cells[index])]));

const toNightValues = (rows: readonly Cell[][]): NightValues[] =>
  rows.flatMap(([night, hasDetails, ...cells]) =>
    night instanceof Temporal.PlainDate
      ? [
          {
            night,
            hasDetails: hasDetails === true,
            values: toMetricValues(cells),
          },
        ]
      : [],
  );

const toPercentileRows = (rows: readonly Cell[][]): PercentileRow[] =>
  rows.flatMap(([start, signal, p50, p95]) =>
    start instanceof Temporal.PlainDate &&
    typeof signal === "string" &&
    isOneOf(valuesOf(PercentileSignal), signal)
      ? [{ start, signal, p50: toNumber(p50), p95: toNumber(p95) }]
      : [],
  );

/** Returns the unit that a nights metric or a samples column is stored in. */
export function storedUnitOf(dataset: "nights" | "samples", name: string): ColumnUnit | undefined {
  const column = (dataset === "nights" ? NIGHTS_METRICS : samples.columns).find(
    (candidate) => candidate.name === name,
  );

  return column === undefined ? undefined : getMetricUnit(column);
}

const toDisplayValue = (
  value: number | null,
  dataset: "nights" | "samples",
  name: string,
): number | null => {
  const stored = storedUnitOf(dataset, name);

  return value === null || stored === undefined ? value : toDisplay(value, stored);
};

/** Converts a night's or a bucket's metrics from stored units to display units. */
const toDisplayValues = (values: MetricValues): MetricValues =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, toDisplayValue(value, "nights", name)]),
  );

function groupBy<Row>(
  rows: readonly Row[],
  getStart: (row: Row) => Temporal.PlainDate,
): Map<string, Row[]> {
  return Map.groupBy(rows, (row) => getStart(row).toString());
}

function toSamplePercentiles(rows: readonly PercentileRow[]): SamplePercentiles {
  const bySignal = new Map(rows.map((row) => [row.signal, row]));
  const getPercentiles = (signal: PercentileSignal): SamplePercentiles[PercentileSignal] => ({
    p50: toDisplayValue(bySignal.get(signal)?.p50 ?? null, "samples", signal),
    p95: toDisplayValue(bySignal.get(signal)?.p95 ?? null, "samples", signal),
  });

  return {
    [PercentileSignal.Leak]: getPercentiles(PercentileSignal.Leak),
    [PercentileSignal.MaskPressure]: getPercentiles(PercentileSignal.MaskPressure),
  };
}

/**
 * Builds one `SummaryBucket` per entry of `buckets` from the rows of its nights. It combines a
 * bucket's `nights` rows with `combine` and converts the result to display units. For a week or
 * month, it first calls `fillAdjusted` on each night. A whole week or month uses ingest's sample
 * percentiles, and a cut one uses the percentiles computed for its nights in the range. A `night`
 * bucket sets `samplePercentiles` to null.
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
      detailedNights: rows.filter(({ hasDetails }) => hasDetails).length,
      values: toDisplayValues(
        combine(
          rows.map(({ values }) => (step === SummaryStep.Night ? values : fillAdjusted(values))),
        ),
      ),
      samplePercentiles:
        step === SummaryStep.Night
          ? null
          : toSamplePercentiles((bucket.whole ? storedOf : cutOf).get(key) ?? []),
    };
  });
}

/**
 * Builds a night's adjustments from the night's `adjustments` rows. Each adjustment includes a list
 * of the events that it excluded.
 */
function toAdjustments(
  adjustments: readonly Cell[][],
  excluded: readonly Cell[][],
): NightAdjustment[] {
  const events = excluded.flatMap(([by, ts, type, duration]) =>
    ts instanceof Temporal.Instant &&
    typeof type === "string" &&
    isOneOf(valuesOf(EventType), type) &&
    typeof duration === "number"
      ? [
          {
            by,
            // Rounds to whole milliseconds, because the `duration` column stores fractional seconds
            // and `Temporal.Duration.from` accepts only integers.
            event: {
              ts,
              type,
              duration: Temporal.Duration.from({ milliseconds: Math.round(duration * 1000) }),
            },
          },
        ]
      : [],
  );

  return adjustments.flatMap(([adjustment, minutes]) =>
    typeof adjustment === "string" &&
    isOneOf(valuesOf(Adjustment), adjustment) &&
    typeof minutes === "number"
      ? [
          {
            adjustment,
            minutes,
            events: events.filter(({ by }) => by === adjustment).map(({ event }) => event),
          },
        ]
      : [],
  );
}

/**
 * Holds the rows that `toNightSummary` reads. The values are in stored units, and a missing row is
 * undefined.
 */
type NightRows = {
  night: Temporal.PlainDate;
  row: Pick<NightValues, "hasDetails" | "values"> | undefined;
  adjustments: NightAdjustment[];
  strDay: { usage: number } | undefined;
  /** The rows of the `PREVIOUS_NIGHTS` nights before `night`. */
  previous: readonly Pick<NightValues, "values">[];
};

/**
 * Builds the summary of one night. `row` is the night's row in `nights`, and `strDay` is the night's
 * row in `daily_usage`. For last night, `toNightSummary` ignores a `row` without detail files,
 * because the files can still arrive.
 */
export function toNightSummary(
  { night, row, adjustments, strDay, previous }: NightRows,
  now: Temporal.Instant,
  home: DataMissingHome,
): NightSummary {
  const lastNight = getLastNightKey(now, home.zone);
  const isLastNight = night.equals(lastNight);
  const shared = {
    night,
    lastNight,
    previous: {
      nights: previous.length,
      values: toDisplayValues(combine(previous.map(({ values }) => fillAdjusted(values)))),
    },
  };

  if (row !== undefined && (row.hasDetails || !isLastNight)) {
    return {
      ...shared,
      status: "recorded",
      values: toDisplayValues(row.values),
      adjustments,
    };
  }

  if (!isLastNight) {
    return { ...shared, status: strDay?.usage === 0 ? "unused" : "none" };
  }

  const status = getWaitingStatus(strDay, now, home);

  return status === "missing"
    ? { ...shared, status, deadline: getDataDeadline(night, home) }
    : { ...shared, status };
}

export class SummaryService {
  /** `publicUrl` is the base URL of the trends page links that the service returns. */
  constructor(
    private readonly runner: QueryRunner,
    private readonly publicUrl: URL,
    private readonly clock: () => Temporal.Instant,
    private readonly home: DataMissingHome,
  ) {}

  /** Returns one night's status, and its values when airway has them. `night` defaults to last night. */
  @Traced()
  async summarizeNight(
    input: NightInput,
    signal: AbortSignal,
  ): Promise<Ran<NightSummary> | RunRefused> {
    const span = getCurrentSpan();
    const now = this.clock();
    const night = input.night ?? getLastNightKey(now, this.home.zone);
    const values = [night.toString()];

    span.setAttribute(ATTR_AIRWAY_NIGHT, night.toString());

    const outcome = await this.runner.run(
      [
        { text: NIGHT, values },
        { text: NIGHT_USAGE, values },
        { text: NIGHT_ADJUSTMENTS, values },
        { text: NIGHT_EXCLUDED, values },
        {
          text: NIGHTS,
          values: [
            night.subtract({ days: PREVIOUS_NIGHTS }).toString(),
            night.subtract({ days: 1 }).toString(),
          ],
        },
      ],
      signal,
    );
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [nights, usage, adjustments, excluded, previous] = outcome.results;
    const [row] = nights.rows;
    const used = toNumber(usage.rows[0]?.[0]);

    const summary = toNightSummary(
      {
        night,
        row:
          row === undefined
            ? undefined
            : { hasDetails: row[0] === true, values: toMetricValues(row.slice(1)) },
        adjustments: toAdjustments(adjustments.rows, excluded.rows),
        strDay: used === null ? undefined : { usage: used },
        previous: toNightValues(previous.rows),
      },
      now,
      this.home,
    );

    span.setAttribute(ATTR_AIRWAY_SUMMARY_STATUS, summary.status);

    return { kind: "ran", result: summary };
  }

  /**
   * Lists the settings changes and machine changes in the range. Setting values are in the device's
   * units.
   */
  @Traced()
  async listSettingsChanges(
    { from, to }: NightRange,
    signal: AbortSignal,
  ): Promise<Ran<SettingChange[]> | RunRefused> {
    const span = getCurrentSpan();

    const outcome = await this.runner.run(
      [{ text: SETTINGS_CHANGES, values: [from.toString(), to.toString()] }],
      signal,
    );
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [{ rows }] = outcome.results;
    const changes = rows.flatMap(([night, setting, oldValue, newValue]): SettingChange[] =>
      night instanceof Temporal.PlainDate && typeof setting === "string"
        ? [{ night, setting, oldValue: toNumber(oldValue), newValue: toNumber(newValue) }]
        : [],
    );

    span.setAttribute(ATTR_AIRWAY_SUMMARY_CHANGES, changes.length);

    return { kind: "ran", result: changes };
  }

  /**
   * Returns a bucket for every night, week, or month of the range. The statements run in one
   * transaction, so they all read the same snapshot even if an import finishes during the call.
   */
  @Traced()
  async summarizeRange(
    range: SummaryRange,
    signal: AbortSignal,
  ): Promise<Ran<RangeSummary> | RunRefused> {
    const span = getCurrentSpan();
    const { from, to, step } = range;
    const buckets = groupNights(range);
    const cutBuckets = step === SummaryStep.Night ? [] : buckets.filter(({ whole }) => !whole);
    const toDates = (pick: (bucket: NightBucket) => Temporal.PlainDate): string[] =>
      cutBuckets.map((bucket) => pick(bucket).toString());
    const bounds = [from.toString(), to.toString()];

    span.setAttributes({
      [ATTR_AIRWAY_SUMMARY_STEP]: step,
      [ATTR_AIRWAY_SUMMARY_NIGHTS]: from.until(to).days + 1,
      [ATTR_AIRWAY_SUMMARY_BUCKETS]: buckets.length,
      [ATTR_AIRWAY_SUMMARY_RECOMPUTED]: cutBuckets.length,
    });

    const outcome = await this.runner.run(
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
            toDates(({ start }) => start),
            toDates((bucket) => bucket.from),
            toDates((bucket) => bucket.to),
          ],
        },
      ],
      signal,
    );
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [nights, usedDays, stored, cut] = outcome.results;

    return {
      kind: "ran",
      result: {
        ...range,
        buckets: toBuckets(buckets, step, {
          nights: toNightValues(nights.rows),
          usedDays: usedDays.rows.flatMap(([day]) =>
            day instanceof Temporal.PlainDate ? [day] : [],
          ),
          stored: toPercentileRows(stored.rows),
          cut: toPercentileRows(cut.rows),
        }),
        link: new URL(buildTrendsLink(range), this.publicUrl).href,
      },
    };
  }
}
