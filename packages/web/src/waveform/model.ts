import type { WaveformEvent } from "@airway/contract/api/waveform";

/** Lists the signals that the waveform viewer plots. */
export enum WaveformSignal {
  Flow = "flow",
  Pressure = "pressure",
  Leak = "leak",
  FlowLimitation = "flow_limitation",
}

/**
 * Describes one signal's values from one recording file. Values are evenly spaced from `start`,
 * `step` milliseconds apart. When a bucket contains more than two samples, the piece lists each
 * bucket's lowest value in `min` and highest value in `max`. Otherwise the piece lists the raw
 * samples in `values`.
 */
export type WaveformPiece = { start: Temporal.Instant; step: number } & (
  | { kind: "range"; min: number[]; max: number[] }
  | { kind: "samples"; values: number[] }
);

/**
 * Describes one signal's values in its display unit, with one piece per recording file. `unit`
 * names the display unit.
 */
export type WaveformSeries = { unit: string; pieces: WaveformPiece[] };

/**
 * Holds the signals and events that the viewer plots for one window. `signals` has each signal's
 * values, keyed by signal name.
 */
export type WaveformData = {
  signals: Record<WaveformSignal, WaveformSeries>;
  /** `events` contains every event that overlaps the window. */
  events: WaveformEvent[];
};
