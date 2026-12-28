import { formatCount } from "../lib/format.ts";
import type { TimeRange } from "./extent.ts";

/**
 * Returns the label for the sessions that `range` overlaps:
 *
 * - `Session 2` when it overlaps only the night's second session
 * - `2 sessions` when it overlaps two sessions
 * - null when it overlaps no session
 *
 * `sessions` must be in time order.
 */
export function formatSessionLabel(
  sessions: readonly TimeRange[],
  range: TimeRange,
): string | null {
  const numbers = sessions.flatMap((session, index) =>
    Temporal.Instant.compare(session.from, range.to) < 0 &&
    Temporal.Instant.compare(session.to, range.from) > 0
      ? [index + 1]
      : [],
  );
  const [only] = numbers;

  if (only === undefined) {
    return null;
  }

  return numbers.length === 1
    ? `Session ${only.toString()}`
    : formatCount(numbers.length, "session");
}
