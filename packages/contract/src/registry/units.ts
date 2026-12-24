/**
 * Describes a column's unit and number of decimal places. For a machine signal, both come from the
 * signal's EDF header. For a computed column, the registry sets both.
 */
export type ColumnUnit = { unit: string; decimals: number };

type Conversion = { unit: string; factor: number };

// Maps each stored unit listed here to its display unit. The app shows any other unit as stored.
const DISPLAY: Record<string, Conversion> = {
  "L/s": { unit: "L/min", factor: 60 },
  L: { unit: "mL", factor: 1000 },
  // An EDF header is ASCII, so it stores this unit as cmH2O.
  cmH2O: { unit: "cmH₂O", factor: 1 },
};
// A header step such as 1/3 has no exact decimal form, so it gets this many.
const MAX_DECIMALS = 6;

const conversionFor = (unit: string): Conversion => DISPLAY[unit] ?? { unit, factor: 1 };

const GUARD_DECIMALS = 6;
/**
 * Rounds `value` to `decimals` + 6 places. The rounding removes float error, such as
 * 68.4 / 60 = 1.1400000000000001. The 6 extra places preserve a value between two steps, such as
 * an average or a filter bound.
 */
export const round = (value: number, decimals: number): number =>
  Math.round(value * getRoundScale(decimals)) / getRoundScale(decimals);

/** Returns the number that `round` multiplies a value by before it rounds to an integer. */
export const getRoundScale = (decimals: number): number => 10 ** (decimals + GUARD_DECIMALS);

/**
 * Returns the number of decimals needed to write every multiple of `step`, an EDF signal's
 * physical step.
 */
export function getDecimalsForStep(step: number): number {
  for (let decimals = 0; decimals < MAX_DECIMALS; decimals += 1) {
    const scaled = step * 10 ** decimals;

    if (Math.abs(scaled - Math.round(scaled)) < 1e-9) {
      return decimals;
    }
  }

  return MAX_DECIMALS;
}

/**
 * Returns the unit that the app shows for a stored unit. `DISPLAY` lists the units that change.
 */
export function getDisplayUnit(stored: ColumnUnit): ColumnUnit {
  const { unit, factor } = conversionFor(stored.unit);

  return { unit, decimals: getDecimalsForStep(factor / 10 ** stored.decimals) };
}

/**
 * Returns the label for a value that the app shows in its stored unit. `cmH2O` becomes `cmH₂O`.
 * Every other unit is returned as is, including one that the app converts elsewhere, such as `L/s`.
 */
export function getStoredUnitLabel(stored: string): string {
  const { unit, factor } = conversionFor(stored);

  return factor === 1 ? unit : stored;
}

/** Converts a stored value to its display unit. */
export function toDisplay(value: number, stored: ColumnUnit): number {
  return round(value * conversionFor(stored.unit).factor, getDisplayUnit(stored).decimals);
}

/** Converts a value in the display unit, such as a filter bound, to the stored unit. */
export function toStored(value: number, stored: ColumnUnit): number {
  return round(value / conversionFor(stored.unit).factor, stored.decimals);
}
