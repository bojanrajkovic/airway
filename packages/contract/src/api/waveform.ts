import { z } from "zod";
import { Instant, PlainDate } from "../dates.ts";
import type { EventType } from "../derived/values.ts";

/**
 * A stretch of one night for the waveform viewer to show, with `from` before `to`. The viewer's
 * route and MCP's `open_waveform` both validate their input with it.
 */
export const WaveformRange = z
  .strictObject({ night: PlainDate, from: Instant, to: Instant })
  .refine(({ from, to }) => Temporal.Instant.compare(from, to) < 0, {
    path: ["to"],
    error: "`from` must be before `to`",
  });
export type WaveformRange = z.infer<typeof WaveformRange>;

/**
 * Returns the path of the waveform viewer at a stretch of one night. The server and the web app
 * both build their links with it.
 */
export function waveformLink({ night, from, to }: WaveformRange): string {
  return `/waveform/${night.toString()}/${from.toString()}/${to.toString()}`;
}

/** `waveform.night` takes the night to show. */
export const WaveformNight = z.strictObject({ night: PlainDate });
export type WaveformNight = z.infer<typeof WaveformNight>;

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
 * Describes an event that the machine flagged. `duration` is null for an event that the machine
 * doesn't time. `ts` is the event's start, or the event's end when `duration` is null.
 * `outsideMaskOn` is true for an event that fell outside every mask-on period of its night.
 */
export type WaveformEvent = {
  ts: Temporal.Instant;
  type: EventType;
  duration: Temporal.Duration | null;
  outsideMaskOn: boolean;
};

/**
 * Holds the signals and events that the viewer plots for one window. `signals` has each signal's
 * values, keyed by signal name.
 */
export type WaveformData = {
  signals: Record<WaveformSignal, WaveformSeries>;
  /** `events` contains every event that overlaps the window. */
  events: WaveformEvent[];
};

/**
 * `waveform.night` returns a whole night's sessions, recorded time ranges, and events. The viewer
 * shows them in a strip above the signal plots.
 */
export type WaveformOverview = {
  night: Temporal.PlainDate;
  sessions: { from: Temporal.Instant; to: Temporal.Instant }[];
  /** BRP files cover these time ranges. The viewer can show waveforms only inside these ranges. */
  segments: { from: Temporal.Instant; to: Temporal.Instant }[];
  events: WaveformEvent[];
};
