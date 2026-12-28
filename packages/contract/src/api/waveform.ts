import { z } from "zod";
import { Instant, PlainDate } from "../dates.ts";
import type { Adjustment, EventType } from "../derived/values.ts";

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
export function buildWaveformLink({ night, from, to }: WaveformRange): string {
  return `/waveform/${night.toString()}/${from.toString()}/${to.toString()}`;
}

/** `waveform.night` takes the night to show. */
export const WaveformNight = z.strictObject({ night: PlainDate });
export type WaveformNight = z.infer<typeof WaveformNight>;

/**
 * Describes an event that the machine flagged. `duration` is null for an event that the machine
 * doesn't time. `ts` is the event's start, or the event's end when `duration` is null.
 * `outsideMaskOn` is true for an event that fell outside every mask-on period of its night.
 * `excludedBy` is the adjustment that excluded the event from the adjusted AHI, or null when the
 * adjusted AHI includes the event.
 */
export type WaveformEvent = {
  ts: Temporal.Instant;
  type: EventType;
  duration: Temporal.Duration | null;
  outsideMaskOn: boolean;
  excludedBy: Adjustment | null;
};

/**
 * `waveform.night` returns a whole night's sessions, recorded time ranges, disconnections, and
 * events. The viewer shows the sessions and events in a strip under the signal plots.
 */
export type WaveformOverview = {
  night: Temporal.PlainDate;
  sessions: { from: Temporal.Instant; to: Temporal.Instant }[];
  /**
   * BRP files cover these time ranges. A session can include time that no file recorded, and the
   * viewer can show waveforms only inside these ranges.
   */
  segments: { from: Temporal.Instant; to: Temporal.Instant }[];
  /** The hose was disconnected during these time ranges. */
  disconnections: { from: Temporal.Instant; to: Temporal.Instant }[];
  events: WaveformEvent[];
};
