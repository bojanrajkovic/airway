import type { WaveformEvent } from "@airway/contract/api/waveform";
import type { TimeRange } from "./extent.ts";

const MS_PER_SECOND = 1000;

/**
 * Returns the time an event ends, in epoch milliseconds. An event without a duration ends at its
 * `ts`.
 */
export function eventEnd({ ts, duration }: Pick<WaveformEvent, "ts" | "duration">): number {
  return ts.epochMilliseconds + (duration ?? 0) * MS_PER_SECOND;
}

/**
 * Returns the events in `events` that overlap `range`, in their order in `events`. An event
 * overlaps the range when it starts before the range ends and ends at or after the range's start.
 * An event's `ts` is its start, or its end when it has no duration, so an event without a duration
 * overlaps the range that contains its `ts`.
 */
export function eventsIn(events: readonly WaveformEvent[], range: TimeRange): WaveformEvent[] {
  return events.filter(
    (event) =>
      event.ts.epochMilliseconds < range.to.epochMilliseconds &&
      eventEnd(event) >= range.from.epochMilliseconds,
  );
}
