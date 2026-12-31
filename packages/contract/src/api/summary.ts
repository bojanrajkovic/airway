import { z } from "zod";
import { PlainDate } from "../dates.ts";
import { PercentileSignal, type Adjustment, type EventType } from "../derived/values.ts";
import { valuesOf } from "../enum.ts";
import { Granularity } from "../registry/define.ts";
import { LIMITS } from "../query/spec.ts";

/**
 * Lists the steps that a summary can bucket nights by. A `week` is an ISO week, which starts on
 * Monday.
 */
export enum SummaryStep {
  Night = "night",
  Week = "week",
  Month = "month",
}

/** Maps each query step that buckets whole nights to its summary step. */
export const SUMMARY_STEPS: Partial<Record<Granularity, SummaryStep>> = {
  [Granularity.Night]: SummaryStep.Night,
  [Granularity.Week]: SummaryStep.Week,
  [Granularity.Month]: SummaryStep.Month,
};

/** Maps each summary step to the query step that buckets the same nights. */
export const STEP_GRANULARITIES: Record<SummaryStep, Granularity> = {
  [SummaryStep.Night]: Granularity.Night,
  [SummaryStep.Week]: Granularity.Week,
  [SummaryStep.Month]: Granularity.Month,
};

/**
 * Maps each summary step to the label of the bucket column in a finding's snapshot. The web app reads the
 * label back to find the snapshot's step.
 */
export const BUCKET_LABELS: Record<SummaryStep, string> = {
  [SummaryStep.Night]: "Night",
  [SummaryStep.Week]: "Week",
  [SummaryStep.Month]: "Month",
};

const range = { from: PlainDate, to: PlainDate };
const isInOrder = ({ from, to }: { from: Temporal.PlainDate; to: Temporal.PlainDate }): boolean =>
  Temporal.PlainDate.compare(from, to) <= 0;
const IN_ORDER = { error: "`from` must be on or before `to`" };

/**
 * Validates the range of nights that `summary.settingsChanges` takes. The range includes both
 * `from` and `to`.
 */
export const NightRange = z.strictObject(range).refine(isInOrder, IN_ORDER);
export type NightRange = z.infer<typeof NightRange>;

/**
 * Validates the input of `summary.range` and `summarize_nights`. A range can cover at most
 * `LIMITS.nights` nights, the limit that queries use.
 */
export const SummaryRange = z
  .strictObject({ ...range, step: z.enum(SummaryStep) })
  .refine(isInOrder, IN_ORDER)
  .refine(({ from, to }) => from.until(to).days < LIMITS.nights, {
    path: ["to"],
    error: `a summary covers at most ${LIMITS.nights.toFixed(0)} nights`,
  });
export type SummaryRange = z.infer<typeof SummaryRange>;

/**
 * Builds the trends page's path for a range and step, for example
 * `/trends/week/2030-01-01/2030-01-31`.
 */
export function buildTrendsLink({ from, to, step }: SummaryRange): string {
  return `/trends/${step}/${from.toString()}/${to.toString()}`;
}

/** Maps each `nights` metric's column name to the metric's value. */
export type MetricValues = Record<string, number | null>;

/**
 * Maps each percentile signal to its P50 and P95 over a bucket's nights, recomputed from the
 * signal's 2 s samples.
 */
export type SamplePercentiles = Record<
  PercentileSignal,
  { p50: number | null; p95: number | null }
>;

/**
 * Lists each sample percentile metric. An entry's `name`, such as `leak_samples_p95`, is the
 * metric name that `summarize_nights` uses. `samplePercentiles[signal][percentile]` holds its value.
 */
export const SAMPLE_METRICS = valuesOf(PercentileSignal).flatMap((signal) =>
  (["p50", "p95"] as const).map((percentile) => ({
    name: `${signal}_samples_${percentile}`,
    signal,
    percentile,
  })),
);

/** Describes one step of a summary, which covers a night, a week, or a month. */
export type SummaryBucket = {
  /**
   * `start` is the bucket's first night. For a week that's a Monday, and for a month it's the
   * 1st.
   */
  start: Temporal.PlainDate;
  /** `nights` counts the bucket's nights in the range. */
  nights: number;
  /** `usedNights` counts the nights in the range that have any use recorded in STR.edf. */
  usedNights: number;
  /**
   * `summarizedNights` counts the nights in the range that have a `nights` row. The metrics in
   * `values` come from these nights.
   */
  summarizedNights: number;
  /**
   * `detailedNights` counts the summarized nights whose detail files were imported. Event counts
   * and sample percentiles come only from these nights.
   */
  detailedNights: number;
  /** `values` are in display units. */
  values: MetricValues;
  /**
   * `samplePercentiles` has the P50 and P95 of the samples from the bucket's detailed nights, in
   * display units. It's null on a `night` bucket, whose `values` contain the machine's percentiles.
   */
  samplePercentiles: SamplePercentiles | null;
};

/** `summary.range` returns a bucket for every step in the range, including the empty buckets. */
export type RangeSummary = SummaryRange & {
  buckets: SummaryBucket[];
  /**
   * Opens the trends page for the same range and step. The link is the path from
   * `buildTrendsLink`, made absolute.
   */
  link: string;
};

/**
 * Describes one adjustment that airway made to a night's AHI. `minutes` is the time that it
 * subtracted from the usage, and `events` lists the events that it excluded, in time order.
 */
export type NightAdjustment = {
  adjustment: Adjustment;
  minutes: number;
  events: { ts: Temporal.Instant; type: EventType; duration: Temporal.Duration }[];
};

/** Validates the input of `summary.night`. Without `night`, the summary covers last night. */
export const NightInput = z.strictObject({ night: PlainDate.optional() });
export type NightInput = z.infer<typeof NightInput>;

/** The number of previous nights that `summary.night` compares a night with. */
export const PREVIOUS_NIGHTS = 30;

/**
 * Describes the `PREVIOUS_NIGHTS` calendar nights before a night. `nights` is the number of those
 * nights that have figures. `values` has the combined figures for those nights, in display units.
 * `summary.range` uses the same calculations for a week or month.
 */
export type PreviousNights = { nights: number; values: MetricValues };

/**
 * Lists the fields that every `NightSummary` has. `lastNight` is last night's date, so a caller can
 * check whether `night` is last night.
 */
type NightSummaryBase = {
  night: Temporal.PlainDate;
  lastNight: Temporal.PlainDate;
  previous: PreviousNights;
};

/**
 * Describes a night that airway has figures for. `adjustments` lists the adjustments that airway
 * made to the night's AHI. Last night is `recorded` only after its detail files are imported. An
 * earlier night is `recorded` even if airway has only the machine's daily summary.
 */
export type RecordedNight = NightSummaryBase & {
  status: "recorded";
  values: MetricValues;
  adjustments: NightAdjustment[];
};

/** Describes last night if its detail files didn't arrive by `deadline`. */
export type MissingNight = NightSummaryBase & { status: "missing"; deadline: Temporal.Instant };

/**
 * Describes a night without figures. `status` is the reason:
 *
 * - `pending`: last night's detail files haven't arrived, and the deadline for them hasn't passed.
 * - `unused`: the machine recorded no use.
 * - `none`: airway has no record of the night. Last night is never `none`.
 */
export type EmptyNight = NightSummaryBase & { status: "pending" | "unused" | "none" };

/** `summary.night` returns one night's status, and its figures when airway has them. */
export type NightSummary = RecordedNight | MissingNight | EmptyNight;

/**
 * Describes one machine setting that changed on a night. The values are in the device's units, as
 * STR.edf records them.
 */
export type SettingChange = {
  night: Temporal.PlainDate;
  /**
   * The setting's name in the `settings_changes` table, such as `max_pressure`, or `MACHINE_SETTING`
   * when the night is the first on another machine.
   */
  setting: string;
  oldValue: number | null;
  newValue: number | null;
};
