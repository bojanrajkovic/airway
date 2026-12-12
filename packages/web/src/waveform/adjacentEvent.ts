// Works out the window that the waveform viewer's "Previous event" and "Next event" buttons show.
import type { WaveformEvent } from "@airway/contract/api/waveform";
import { eventEnd } from "./events.ts";
import { sameRange, type TimeRange } from "./extent.ts";
import { middleOf, rangeAround, settleWindow } from "./moveWindow.ts";

/** Lists the two directions in which the event buttons step through a night's events. */
export enum Direction {
  Previous = "previous",
  Next = "next",
}

/** Returns the time halfway through an event, in epoch milliseconds. */
const eventMiddle = (event: WaveformEvent): number =>
  (event.ts.epochMilliseconds + eventEnd(event)) / 2;

/**
 * Returns `window` moved to the event before or after it, with its length unchanged, or null when
 * no event is left to move to:
 *
 * - For `Previous`, the event is the one with the nearest middle before the window's middle. For
 *   `Next`, it's the one with the nearest middle after the window's middle.
 * - The result's middle is the event's middle. Near the night's start or end, `settleWindow` moves
 *   the result inside `extent`, so the event is off-center.
 * - The function skips an event whose result equals `window`, because the window already shows
 *   that event. It skips the event that the window is centered on, even when rounding the window
 *   to whole seconds leaves the two middles a fraction of a second apart. Near the night's start
 *   or end, it also skips every event that is too close to that end for the window to center on.
 */
export function adjacentEventWindow(
  events: readonly WaveformEvent[],
  window: TimeRange,
  extent: TimeRange,
  direction: Direction,
): TimeRange | null {
  const middle = middleOf(window);
  const length = window.to.epochMilliseconds - window.from.epochMilliseconds;
  // A positive distance means that the event is in `direction` from the window's middle.
  const sign = direction === Direction.Next ? 1 : -1;
  let nearest: { distance: number; target: TimeRange } | null = null;

  for (const event of events) {
    const distance = (eventMiddle(event) - middle) * sign;

    if (distance > 0 && (nearest === null || distance < nearest.distance)) {
      // `settleWindow` rounds the window to whole seconds and moves it inside `extent`, so
      // `target` equals the window that the page writes to its address.
      const target = settleWindow(rangeAround(eventMiddle(event), length), extent);

      if (!sameRange(target, window)) {
        nearest = { distance, target };
      }
    }
  }

  return nearest?.target ?? null;
}
