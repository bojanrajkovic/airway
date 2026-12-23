// Moves the waveform viewer's window inside a night's extent.
import type { TimeRange } from "./extent.ts";

const SECOND_MS = 1000;
// A zoom in stops at this length, which is long enough for two or three breaths.
const MIN_WINDOW_MS = 10_000;

const fromMs = (ms: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(Math.round(ms));

/** Returns the time halfway through `range`, in epoch milliseconds. */
export const middleOf = ({ from, to }: TimeRange): number =>
  (from.epochMilliseconds + to.epochMilliseconds) / 2;

/** Returns the range of `length` milliseconds around `middle`, a time in epoch milliseconds. */
export function createRangeAround(middle: number, length: number): TimeRange {
  return { from: fromMs(middle - length / 2), to: fromMs(middle + length / 2) };
}

/**
 * Returns `window` moved so that all of it is inside `extent`, with its length unchanged. Returns
 * `extent` for a window that is at least as long as the extent.
 */
export function shiftInside({ from, to }: TimeRange, extent: TimeRange): TimeRange {
  const [start, end] = [extent.from.epochMilliseconds, extent.to.epochMilliseconds];
  const length = to.epochMilliseconds - from.epochMilliseconds;

  if (length >= end - start) {
    return extent;
  }

  const shifted = Math.min(Math.max(from.epochMilliseconds, start), end - length);

  return { from: fromMs(shifted), to: fromMs(shifted + length) };
}

/**
 * Returns `window` moved later by `ms` milliseconds, or earlier for a negative `ms`. `shiftInside`
 * keeps the result inside `extent`.
 */
export function panWindow({ from, to }: TimeRange, ms: number, extent: TimeRange): TimeRange {
  return shiftInside(
    { from: fromMs(from.epochMilliseconds + ms), to: fromMs(to.epochMilliseconds + ms) },
    extent,
  );
}

/**
 * Returns `window` with its length multiplied by `factor`, so a factor below 1 zooms in.
 *
 * - `anchor` is the same share of the way through the window before and after the zoom, so a zoom
 *   around the mouse pointer keeps the time under the pointer in place.
 * - The result is at least 10 seconds long and at most as long as the extent. A window that is
 *   already shorter than 10 seconds keeps its length when it zooms in.
 * - `shiftInside` moves the result inside `extent`.
 */
export function zoomWindow(
  { from, to }: TimeRange,
  anchor: Temporal.Instant,
  factor: number,
  extent: TimeRange,
): TimeRange {
  const length = to.epochMilliseconds - from.epochMilliseconds;
  const longest = extent.to.epochMilliseconds - extent.from.epochMilliseconds;
  const zoomed = Math.min(Math.max(length * factor, Math.min(MIN_WINDOW_MS, length)), longest);
  const share = (anchor.epochMilliseconds - from.epochMilliseconds) / length;
  const start = anchor.epochMilliseconds - share * zoomed;

  return shiftInside({ from: fromMs(start), to: fromMs(start + zoomed) }, extent);
}

/**
 * Returns the instant at `share` of the window's length after its start: 0 is the start, and 1 is
 * the end.
 */
export function instantAt({ from, to }: TimeRange, share: number): Temporal.Instant {
  return fromMs(from.epochMilliseconds + share * (to.epochMilliseconds - from.epochMilliseconds));
}

/**
 * Describes one turn of the wheel over the lanes. `dx` and `dy` are the scrolled distances in
 * pixels, and `share` is the pointer's distance from the lanes' left edge as a share of their
 * width.
 */
type Wheel = { dx: number; dy: number; shiftKey: boolean; ctrlKey: boolean; share: number };

// A zoom multiplies the window's length by e^(pixels × rate). A mouse wheel's notch is about 100
// pixels, which changes the length by a fifth. The browser reports a trackpad pinch as wheel
// events with `ctrlKey` set and a few pixels each, so a pinch uses the higher rate.
const WHEEL_ZOOM_RATE = 0.002;
const PINCH_ZOOM_RATE = 0.01;

/**
 * Returns `window` after one turn of the wheel over lanes that are `width` pixels wide:
 *
 * - A horizontal scroll, or a vertical scroll with Shift, pans by the scrolled share of the width.
 * - A vertical scroll zooms around the time under the pointer: down zooms out, and up zooms in.
 * - A scroll in both directions pans when its horizontal distance is longer, and zooms otherwise,
 *   so a two-finger pan that drifts up or down doesn't zoom.
 */
export function moveWindowByWheel(
  window: TimeRange,
  { dx, dy, shiftKey, ctrlKey, share }: Wheel,
  width: number,
  extent: TimeRange,
): TimeRange {
  const [across, along] = shiftKey && dx === 0 ? [dy, 0] : [dx, dy];

  if (Math.abs(across) > Math.abs(along)) {
    const length = window.to.epochMilliseconds - window.from.epochMilliseconds;

    return panWindow(window, (across / width) * length, extent);
  }

  const rate = ctrlKey ? PINCH_ZOOM_RATE : WHEEL_ZOOM_RATE;

  return zoomWindow(window, instantAt(window, share), Math.exp(along * rate), extent);
}

/**
 * Returns `window` rounded to whole seconds, for the page's address:
 *
 * - It rounds the start and the length to the nearest second, so a pan keeps the window's length.
 *   The length is at least one second.
 * - `shiftInside` moves the rounded window inside `extent`.
 */
export function settleWindow({ from, to }: TimeRange, extent: TimeRange): TimeRange {
  const start = Math.round(from.epochMilliseconds / SECOND_MS) * SECOND_MS;
  const seconds = Math.round((to.epochMilliseconds - from.epochMilliseconds) / SECOND_MS);
  const length = Math.max(seconds, 1) * SECOND_MS;

  return shiftInside({ from: fromMs(start), to: fromMs(start + length) }, extent);
}
