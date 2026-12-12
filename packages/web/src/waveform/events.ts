import type { WaveformEvent } from "@airway/contract/api/waveform";

const MS_PER_SECOND = 1000;

/**
 * Returns the time an event ends, in epoch milliseconds. An event without a duration ends at its
 * `ts`.
 */
export function eventEnd({ ts, duration }: Pick<WaveformEvent, "ts" | "duration">): number {
  return ts.epochMilliseconds + (duration ?? 0) * MS_PER_SECOND;
}
