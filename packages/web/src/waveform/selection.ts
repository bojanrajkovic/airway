// Works out the time range that a mouse drag across the lanes selects, and where to draw the
// selection's box.
import type { TimeRange } from "./extent.ts";

/**
 * Returns the range between the two instants of a drag: `anchor`, where the drag started, and
 * `head`, where the pointer is now. Rounds each instant to the nearest whole second and puts the
 * earlier instant first. Returns null when both instants round to the same second, so the result
 * for a click is null.
 */
export function toDragSelection(
  anchor: Temporal.Instant,
  head: Temporal.Instant,
): TimeRange | null {
  const from = anchor.round("second");
  const to = head.round("second");
  const order = Temporal.Instant.compare(from, to);

  if (order === 0) {
    return null;
  }

  return order < 0 ? { from, to } : { from: to, to: from };
}

/**
 * Resolves to the left edge and the width of a selection's box, as shares of the lanes' width from
 * 0 to 1.
 */
type SelectionBox = { left: number; width: number };

/**
 * Returns where to draw `selection` over lanes that show `window`. The box stops at the window's
 * edges. Returns null when the selection is outside the window.
 */
export function getSelectionBox(selection: TimeRange, window: TimeRange): SelectionBox | null {
  const start = window.from.epochMilliseconds;
  const length = window.to.epochMilliseconds - start;
  const getShare = (instant: Temporal.Instant): number =>
    Math.min(Math.max((instant.epochMilliseconds - start) / length, 0), 1);
  const left = getShare(selection.from);
  const width = getShare(selection.to) - left;

  return width > 0 ? { left, width } : null;
}
