import {
  AIRSENSE,
  dataSignals,
  FLOW,
  step,
  type DataLabel,
  type EdfFileType,
} from "@airway/edf/airsense";
import type { Column } from "./define.ts";
import { nights } from "./nights.ts";
import { SAMPLE_SIGNALS, type SampleName } from "./samples.ts";
import { decimalsForStep, type ColumnUnit } from "./units.ts";

/**
 * Pairs signal labels of the file type `F` with the names that airway stores their values under.
 * A name is a dataset column or a setting in `settings_changes`. Ingest skips signals that appear
 * in none of these lists.
 */
type LabelColumns<F extends EdfFileType> = readonly (readonly [
  label: DataLabel<F>,
  name: string,
])[];

/**
 * Pairs each PLD signal with its column in the `samples` dataset. The pairs are in the same order as
 * the dataset's columns.
 */
export const PLD_SAMPLE_COLUMNS: readonly (readonly [
  label: DataLabel<typeof AIRSENSE.pld>,
  name: SampleName,
])[] = SAMPLE_SIGNALS.map(({ recorded, name }) => [recorded.label, name]);

/** Pairs each STR signal that airway stores per night with its column in the `nights` dataset. */
export const STR_NIGHT_COLUMNS: LabelColumns<typeof AIRSENSE.str> = nights.columns.flatMap(
  (column) =>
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
export const STR_SETTINGS: readonly (readonly [label: StrSetting, name: string])[] = dataSignals(
  AIRSENSE.str,
).flatMap(({ label }) =>
  isSetting(label) ? [[label, SETTING_NAMES[label] ?? label] as const] : [],
);

/** Extends `ColumnUnit` with the dataset and column that store a machine signal. */
export type SignalColumnUnit = ColumnUnit & { dataset: string; column_name: string };

// Returns the unit and decimals of each column in `columns`, in the order of `file`'s signals.
function unitRows<F extends EdfFileType>(
  file: F,
  dataset: "nights" | "samples",
  columns: LabelColumns<F>,
): SignalColumnUnit[] {
  const names = new Map<string, string>(columns);

  return dataSignals(file).flatMap((signal) => {
    const column_name = names.get(signal.label);

    return column_name === undefined
      ? []
      : [{ dataset, column_name, unit: signal.unit, decimals: decimalsForStep(step(signal)) }];
  });
}

const flowDecimals = decimalsForStep(step(FLOW));

/**
 * Lists the unit and decimals of each column that stores a machine signal.
 * docs/data-model.md#units explains the decimals.
 */
export const COLUMN_UNITS: readonly SignalColumnUnit[] = [
  ...unitRows(AIRSENSE.str, "nights", STR_NIGHT_COLUMNS),
  ...unitRows(AIRSENSE.pld, "samples", PLD_SAMPLE_COLUMNS),
  { dataset: "breaths", column_name: "amplitude", unit: FLOW.unit, decimals: flowDecimals },
  { dataset: "breaths", column_name: "inspiratory_volume", unit: "L", decimals: flowDecimals },
];

const SIGNAL_UNITS = new Map<string, ColumnUnit>(
  COLUMN_UNITS.map(({ dataset, column_name, unit, decimals }) => [
    `${dataset}.${column_name}`,
    { unit, decimals },
  ]),
);

/**
 * Returns the unit and decimals that a metric column's values are stored in. A machine signal's
 * unit comes from `COLUMN_UNITS`, and a computed metric's unit comes from the registry. Returns
 * `undefined` for a time or dimension column.
 */
export function storedUnit(dataset: string, column: Column): ColumnUnit | undefined {
  if (column.role !== "metric") {
    return undefined;
  }

  return column.unit === "from_header"
    ? SIGNAL_UNITS.get(`${dataset}.${column.name}`)
    : column.unit;
}
