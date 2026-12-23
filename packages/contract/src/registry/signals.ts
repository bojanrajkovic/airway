// The lists in this file pair PLD and STR signals with their dataset columns, and STR settings with
// their names in `settings_changes`.
import { AIRSENSE, getDataSignals, type DataLabel } from "@airway/edf/airsense";
import { nights } from "./nights.ts";
import { SAMPLE_SIGNALS, type SampleName } from "./samples.ts";

/**
 * Pairs each PLD signal with its column in the `samples` dataset. The pairs are in the same order as
 * the dataset's columns.
 */
export const PLD_SAMPLE_COLUMNS: readonly (readonly [
  label: DataLabel<typeof AIRSENSE.pld>,
  name: SampleName,
])[] = SAMPLE_SIGNALS.map(({ recorded, name }) => [recorded.label, name]);

/** Pairs each STR signal that airway stores per night with its column in the `nights` dataset. */
export const STR_NIGHT_COLUMNS: readonly (readonly [
  label: DataLabel<typeof AIRSENSE.str>,
  name: string,
])[] = nights.columns.flatMap((column) =>
  column.role === "metric" && column.recorded?.file === "str"
    ? [[column.recorded.label, column.name] as const]
    : [],
);

/** Resolves to the labels of STR.edf's settings, which all start with `S.`. */
export type StrSetting = Extract<DataLabel<typeof AIRSENSE.str>, `S.${string}`>;

const isSetting = (label: DataLabel<typeof AIRSENSE.str>): label is StrSetting =>
  label.startsWith("S.");

// These settings have their own names in `settings_changes`. Every other setting uses its label
// as its name.
const SETTING_NAMES: Partial<Record<StrSetting, string>> = {
  "S.AS.MinPress": "min_pressure",
  "S.AS.MaxPress": "max_pressure",
  "S.EPR.Level": "epr_level",
  "S.RampTime": "ramp_time",
};

/** Pairs each STR setting with its name in `settings_changes`. */
export const STR_SETTINGS: readonly (readonly [label: StrSetting, name: string])[] = getDataSignals(
  AIRSENSE.str,
).flatMap(({ label }) =>
  isSetting(label) ? [[label, SETTING_NAMES[label] ?? label] as const] : [],
);
