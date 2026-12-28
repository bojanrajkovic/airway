import type { AIRSENSE, DataLabel } from "@airway/edf/airsense";
import { valuesOf } from "../enum.ts";
import { AhiOutcome } from "../derived/values.ts";
import { RuleSet } from "../profile.ts";
import { count, minutes, night } from "./columns.ts";
import {
  Combine,
  dimension,
  enumeration,
  Granularity,
  metric,
  signal,
  time,
  type Dataset,
  type DimensionColumn,
  type MetricColumn,
  type NightsMetric,
  type TimeColumn,
} from "./define.ts";

const STATISTICS = {
  p50: "Median",
  p70: "70th percentile of",
  p95: "95th percentile of",
  max: "Maximum",
} as const;
type Statistic = keyof typeof STATISTICS;

const combined = (column: MetricColumn, combine: Exclude<Combine, Combine.Rate>): NightsMetric => ({
  ...column,
  combine,
});

type StrLabel = DataLabel<typeof AIRSENSE.str>;
/** Maps each statistic to the suffix of its STR labels, such as `95` in `Leak.95`. */
type Suffixes = { p50: "50"; p70: "70"; p95: "95"; max: "Max" };
/** Resolves to the STR labels of one statistic, such as `Leak.95` and `MaskPress.95` for `p95`. */
type StatisticLabel<S extends Statistic> = Extract<StrLabel, `${string}.${Suffixes[S]}`>;
/** Resolves to the prefixes of one statistic's STR labels, such as `Leak` in `Leak.95`. */
type Prefix<S extends Statistic> =
  StatisticLabel<S> extends infer L ? (L extends `${infer P}.${Suffixes[S]}` ? P : never) : never;

/**
 * Builds a column, such as `leak_p95`, for one of the machine's nightly statistics. A percentile's
 * value for a week is the median of its nightly values, and a maximum's value for a week is the
 * highest nightly value.
 */
const machineStatistic = <S extends Statistic>(
  label: StatisticLabel<S>,
  name: string,
  statistic: S,
  what: string,
): NightsMetric =>
  combined(
    signal(
      "str",
      label,
      `${name}_${statistic}`,
      `${STATISTICS[statistic]} ${what} over the night.`,
    ),
    statistic === "max" ? Combine.Max : Combine.Median,
  );

/**
 * Builds a signal's median, 95th percentile, and maximum columns from the STR labels that start with
 * `prefix`.
 */
const machineStatistics = (
  prefix: Prefix<"p50"> & Prefix<"p95"> & Prefix<"max">,
  name: string,
  what: string,
): NightsMetric[] => [
  machineStatistic(`${prefix}.50`, name, "p50", what),
  machineStatistic(`${prefix}.95`, name, "p95", what),
  machineStatistic(`${prefix}.Max`, name, "max", what),
];

const perHour = (label: StrLabel, name: string, what: string): NightsMetric => ({
  ...signal("str", label, name, `${what} per hour of use, as the machine scored them.`),
  combine: Combine.Rate,
  weight: "usage",
});
// airway averages durations and counts over a week's nights, so the week's value is on the same
// scale as one night's value.
const perNight = (column: MetricColumn): NightsMetric => combined(column, Combine.Mean);
const eventCount = (name: string, what: string): NightsMetric =>
  perNight(metric(name, count("events"), `${what} that the machine flagged.`));

type NightsColumn = TimeColumn | DimensionColumn | NightsMetric;

export const nights: Omit<Dataset, "columns"> & {
  columns: readonly [NightsColumn, ...NightsColumn[]];
} = {
  name: "nights",
  description:
    "Each row is one night. The machine's statistics come first, then airway's derived numbers.",
  grain: Granularity.Night,
  columns: [
    night,

    // These columns come from the machine's statistics in STR.edf.
    perNight(signal("str", "Duration", "usage", "Time with the mask on.")),
    perNight(signal("str", "OnDuration", "machine_on", "Time the machine was running.")),
    perNight(
      signal("str", "MaskEvents", "mask_events", "How many times the mask went on or came off."),
    ),
    perHour("AHI", "ahi", "Apneas and hypopneas"),
    perHour("HI", "hi", "Hypopneas"),
    perHour("AI", "ai", "Apneas of every kind"),
    perHour("OAI", "oai", "Obstructive apneas"),
    perHour("CAI", "cai", "Central apneas"),
    perHour("UAI", "uai", "Unclassified apneas"),
    perHour("RIN", "rin", "Arousals from breathing effort"),
    perNight(signal("str", "CSR", "csr", "Time in Cheyne-Stokes breathing.")),
    ...machineStatistics("MaskPress", "mask_pressure", "pressure at the mask"),
    ...machineStatistics("TgtIPAP", "target_ipap", "target pressure on the in-breath"),
    ...machineStatistics("TgtEPAP", "target_epap", "target pressure on the out-breath"),
    machineStatistic("Leak.50", "leak", "p50", "unintentional leak"),
    machineStatistic("Leak.70", "leak", "p70", "unintentional leak"),
    machineStatistic("Leak.95", "leak", "p95", "unintentional leak"),
    machineStatistic("Leak.Max", "leak", "max", "unintentional leak"),
    ...machineStatistics("MinVent", "minute_ventilation", "air moved per minute"),
    ...machineStatistics("RespRate", "respiratory_rate", "breaths per minute"),
    ...machineStatistics("TidVol", "tidal_volume", "air moved by one breath"),
    machineStatistic("AmbHumidity.50", "ambient_humidity", "p50", "humidity of the room air"),
    machineStatistic("HumTemp.50", "humidifier_temperature", "p50", "humidifier plate temperature"),
    machineStatistic("HTubeTemp.50", "tube_temperature", "p50", "heated tube temperature"),
    machineStatistic("HumPow.50", "humidifier_power", "p50", "humidifier heater power"),
    machineStatistic("HTubePow.50", "tube_power", "p50", "heated tube power"),

    // airway derives these columns.
    {
      ...metric(
        "adjusted_ahi",
        { unit: "", decimals: 1 },
        "The machine's AHI without the events that airway excluded, such as apneas scored while the hose was off. The adjustments dataset lists what each adjustment removed. adjusted_ahi is empty when airway can't reproduce the machine's AHI from the events, when less than a minute of usage is left, or when the night has only the machine's daily summary.",
      ),
      combine: Combine.Rate,
      weight: "adjusted_usage",
    },
    perNight(
      metric(
        "adjusted_usage",
        minutes,
        "The usage without the time that airway subtracted, such as the time when the hose was off. It's empty whenever adjusted_ahi is empty.",
      ),
    ),
    perNight(metric("sessions", count("sessions"), "Mask-on periods.")),
    perNight(
      metric(
        "expected_sessions",
        count("sessions"),
        "The machine's count of mask-on periods, which is half the number of mask events.",
      ),
    ),
    dimension(
      "session_count_approximate",
      "boolean",
      "True when airway's count of mask-on periods differs from the machine's count.",
    ),
    perNight(metric("longest_stretch", minutes, "The longest unbroken mask-on period.")),
    eventCount("obstructive_apneas", "Obstructive apneas"),
    eventCount("central_apneas", "Central apneas"),
    eventCount("unclassified_apneas", "Unclassified apneas"),
    eventCount("hypopneas", "Hypopneas"),
    eventCount("arousals", "Arousals"),
    eventCount("events_outside_mask_on", "Events outside every mask-on period"),
    enumeration(
      "ahi_check",
      valuesOf(AhiOutcome),
      "Whether the AHI that airway recomputes from the events equals the machine's AHI.",
    ),
    enumeration(
      "rule_set",
      valuesOf(RuleSet),
      "The scoring rules for the patient's age on this night.",
    ),
    dimension(
      "possibly_corrupted",
      "boolean",
      "True when one of the night's files doesn't match its checksum, has a bad record, or is incomplete.",
    ),
    time("arrived_at", "timestamp", "When the night's files finished arriving."),
    dimension(
      "has_details",
      "boolean",
      "True when the night's detail files were imported. False when the night has only the machine's daily summary.",
    ),
  ],
};
