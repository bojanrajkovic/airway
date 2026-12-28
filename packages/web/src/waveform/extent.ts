// Works out which stretch of a night the waveform viewer can show.
import type { WaveformOverview, WaveformRange } from "@airway/contract/api/waveform";

/** Describes a stretch of time between two instants. */
export type TimeRange = Pick<WaveformRange, "from" | "to">;

const compare = (a: Temporal.Instant, b: Temporal.Instant): number =>
  Temporal.Instant.compare(a, b);
const getEarlier = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant =>
  compare(a, b) <= 0 ? a : b;
const getLater = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant =>
  compare(a, b) >= 0 ? a : b;

const HALF_WINDOW = { seconds: 150 };

/** Returns the 5 minutes centered on `ts`, which a link to one moment of a night opens. */
export const getRangeAround = (ts: Temporal.Instant): TimeRange => ({
  from: ts.subtract(HALF_WINDOW),
  to: ts.add(HALF_WINDOW),
});

/** Returns whether two stretches start at the same instant and end at the same instant. */
export const isSameRange = (a: TimeRange, b: TimeRange): boolean =>
  a.from.equals(b.from) && a.to.equals(b.to);

/**
 * Returns the stretch from the night's first session or recording to its last, or null for a
 * night that has neither. The viewer shows only the time inside this stretch.
 */
export function getNightExtent({
  sessions,
  segments,
}: Pick<WaveformOverview, "sessions" | "segments">): TimeRange | null {
  const [first, ...rest] = [...sessions, ...segments];

  return first === undefined
    ? null
    : rest.reduce<TimeRange>(
        (extent, { from, to }) => ({
          from: getEarlier(extent.from, from),
          to: getLater(extent.to, to),
        }),
        first,
      );
}

/**
 * Rounds `range`'s start down and its end up to whole seconds, and returns the part of the rounded
 * range that's inside `extent`. Returns `extent` when no part of `range` is inside it. Clamping a
 * result again returns the same range.
 */
export function clampRange(range: TimeRange, extent: TimeRange): TimeRange {
  const from = getLater(
    range.from.round({ smallestUnit: "second", roundingMode: "floor" }),
    extent.from,
  );
  const to = getEarlier(
    range.to.round({ smallestUnit: "second", roundingMode: "ceil" }),
    extent.to,
  );

  return compare(from, to) < 0 ? { from, to } : extent;
}

/**
 * Returns the stretches of `range` that none of `segments` covers, in time order. `segments` are
 * the time ranges of a night's recordings.
 */
export function gapsIn(range: TimeRange, segments: readonly TimeRange[]): TimeRange[] {
  const gaps: TimeRange[] = [];
  // The loop has found every gap before `covered`.
  let covered = range.from;

  for (const segment of segments.toSorted((a, b) => compare(a.from, b.from))) {
    if (compare(segment.from, covered) > 0 && compare(covered, range.to) < 0) {
      gaps.push({ from: covered, to: getEarlier(segment.from, range.to) });
    }

    covered = getLater(covered, segment.to);
  }

  return compare(covered, range.to) < 0 ? [...gaps, { from: covered, to: range.to }] : gaps;
}
