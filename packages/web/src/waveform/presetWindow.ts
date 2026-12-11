// Works out the window that each of the waveform viewer's preset buttons shows.
import { sameRange, type TimeRange } from "./extent.ts";
import { shiftInside } from "./moveWindow.ts";

/** Lists the viewer's presets, in the order of their buttons. */
export enum WindowPreset {
  OneMinute = "1m",
  FiveMinutes = "5m",
  ThirtyMinutes = "30m",
  Session = "session",
  Night = "night",
}

const MINUTE_MS = 60_000;

// The presets that have a fixed length, and each one's length in milliseconds.
const LENGTH_PRESETS = [
  WindowPreset.OneMinute,
  WindowPreset.FiveMinutes,
  WindowPreset.ThirtyMinutes,
] as const;
const LENGTH_MS: Record<(typeof LENGTH_PRESETS)[number], number> = {
  [WindowPreset.OneMinute]: MINUTE_MS,
  [WindowPreset.FiveMinutes]: 5 * MINUTE_MS,
  [WindowPreset.ThirtyMinutes]: 30 * MINUTE_MS,
};

const middleOf = ({ from, to }: TimeRange): number =>
  (from.epochMilliseconds + to.epochMilliseconds) / 2;

/** Returns how far `ms` is from `range` in milliseconds, or 0 for a time inside the range. */
const distance = (ms: number, { from, to }: TimeRange): number =>
  Math.max(from.epochMilliseconds - ms, ms - to.epochMilliseconds, 0);

/**
 * Returns the window that `preset` shows, given the window that the viewer shows now:
 *
 * - For a preset with a fixed length, returns a window of that length around the current window's
 *   middle. `shiftInside` moves the window inside `extent`, or returns `extent` when the night is
 *   shorter than the preset.
 * - For Session, returns the session that contains the current window's middle. When the middle is
 *   between sessions, returns the nearest session, or the earlier of two sessions that are equally
 *   near. On a night without sessions, returns `window`.
 * - For Night, returns `extent`.
 *
 * `sessions` must be in time order.
 */
export function presetWindow(
  preset: WindowPreset,
  window: TimeRange,
  extent: TimeRange,
  sessions: readonly TimeRange[],
): TimeRange {
  const middle = middleOf(window);

  if (preset === WindowPreset.Night) {
    return extent;
  }

  if (preset === WindowPreset.Session) {
    return sessions.reduce(
      (nearest, session) =>
        distance(middle, session) < distance(middle, nearest) ? session : nearest,
      sessions[0] ?? window,
    );
  }

  const length = LENGTH_MS[preset];

  return shiftInside(
    {
      from: Temporal.Instant.fromEpochMilliseconds(Math.round(middle - length / 2)),
      to: Temporal.Instant.fromEpochMilliseconds(Math.round(middle + length / 2)),
    },
    extent,
  );
}

/**
 * Returns the preset whose button shows as selected for `window`:
 *
 * - Night when the window is `extent`
 * - Session when the window is one of `sessions`
 * - a fixed-length preset when the window has that preset's length
 * - null for any other window
 */
export function selectedPreset(
  window: TimeRange,
  extent: TimeRange,
  sessions: readonly TimeRange[],
): WindowPreset | null {
  if (sameRange(window, extent)) {
    return WindowPreset.Night;
  }

  if (sessions.some((session) => sameRange(window, session))) {
    return WindowPreset.Session;
  }

  const length = window.to.epochMilliseconds - window.from.epochMilliseconds;

  return LENGTH_PRESETS.find((preset) => LENGTH_MS[preset] === length) ?? null;
}
