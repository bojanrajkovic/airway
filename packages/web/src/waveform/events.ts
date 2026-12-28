import type { WaveformEvent } from "@airway/contract/api/waveform";
import { formatValueLabel } from "../lib/valueLabels.ts";
import type { TimeRange } from "./extent.ts";

/**
 * Returns the time an event ends, in epoch milliseconds. An event without a duration ends at its
 * `ts`.
 */
export function getEventEnd({ ts, duration }: Pick<WaveformEvent, "ts" | "duration">): number {
  return (duration === null ? ts : ts.add(duration)).epochMilliseconds;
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
      getEventEnd(event) >= range.from.epochMilliseconds,
  );
}

/**
 * Returns the notes that the viewer shows after an event's name: `mask off` for an event outside
 * every mask-on period, and the reason that the adjusted AHI excludes the event, such as
 * `hose disconnected`.
 */
export const listEventNotes = ({
  outsideMaskOn,
  excludedBy,
}: Pick<WaveformEvent, "outsideMaskOn" | "excludedBy">): string[] => [
  ...(outsideMaskOn ? ["mask off"] : []),
  ...(excludedBy === null ? [] : [formatValueLabel(excludedBy).toLowerCase()]),
];
