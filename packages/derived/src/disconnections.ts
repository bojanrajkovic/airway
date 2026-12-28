import { Adjustment, AhiOutcome, EventSource } from "@airway/contract/derived/values";
import { PLD_SAMPLE_SECONDS } from "@airway/edf/airsense";
import { AHI_EVENTS } from "./nights.ts";
import type { AdjustedColumns, AdjustmentRow, AllNull, EventRow } from "./rows.ts";
import type { Session, Span } from "./sessions.ts";

/**
 * Describes one PLD file's samples as columns. Sample `i` is element `i` of each array, and the
 * samples are `PLD_SAMPLE_SECONDS` apart.
 */
export type SampleColumns = {
  session: number;
  /** Lists each sample's time in milliseconds since the Unix epoch. */
  ts: Float64Array;
  signals: { leak: Float64Array; mask_pressure: Float64Array };
};

/** Describes a stretch of time in a session when the hose was off. */
export type Disconnection = Span & { session: number };

// `Leak.2s` stores at most 2.00 L/s.
const LEAK_LIMIT = 2;
// The machine's minimum pressure is 4 cmH2O, so the mask gets no therapy below 2 cmH2O.
const PRESSURE_LIMIT = 2;
const MIN_SECONDS = 6;
// The machine leaves gaps of up to about 3 minutes between a session's files. A longer gap can come
// from a file that ingest couldn't read.
const MAX_GAP_SECONDS = 300;

/** Describes a time range in milliseconds since the Unix epoch. */
type Range = { from: number; to: number };

/** Describes a run of disconnected samples. `recorded` leaves out the gaps between files. */
type OffRun = Range & { session: number; recorded: number };

const SAMPLE_MS = PLD_SAMPLE_SECONDS * 1000;

const toRange = ({ start, end }: Span): Range => ({
  from: start.epochMilliseconds,
  to: end.epochMilliseconds,
});

const intersect = (a: Range, b: Range): Range => ({
  from: Math.max(a.from, b.from),
  to: Math.min(a.to, b.to),
});

// Returns the total length of the parts of `ranges` that are inside `span`, in milliseconds.
const measureInside = (span: Range, ranges: readonly Range[]): number =>
  ranges.reduce((total, range) => {
    const { from, to } = intersect(span, range);

    return total + Math.max(0, to - from);
  }, 0);

// Returns the time from a file's first sample to the end of its last, or an empty range for a file
// without samples.
function getRecordedRange({ ts }: SampleColumns): Range {
  const last = ts.at(-1);

  return { from: ts[0] ?? 0, to: last === undefined ? 0 : last + SAMPLE_MS };
}

// Returns every run of disconnected samples in one file, including runs shorter than 6 s.
function findRuns({ session, ts, signals }: SampleColumns): OffRun[] {
  const runs: OffRun[] = [];

  for (const [i, from] of ts.entries()) {
    const leak = signals.leak[i] ?? Number.NaN;
    const pressure = signals.mask_pressure[i] ?? Number.NaN;

    // A missing value is NaN, which fails both comparisons.
    if (leak >= LEAK_LIMIT && pressure < PRESSURE_LIMIT) {
      const run = runs.at(-1);

      if (run?.to === from) {
        run.to += SAMPLE_MS;
        run.recorded += SAMPLE_MS;
      } else {
        runs.push({ session, from, to: from + SAMPLE_MS, recorded: SAMPLE_MS });
      }
    }
  }

  return runs;
}

/**
 * Returns a night's disconnections, as docs/scoring.md describes. `files` lists the night's PLD
 * files in time order.
 */
export function findDisconnections(files: readonly SampleColumns[]): Disconnection[] {
  const joined: OffRun[] = [];
  let previousEnd = 0;

  for (const file of files.filter(({ ts }) => ts.length > 0)) {
    const recorded = getRecordedRange(file);

    for (const run of findRuns(file)) {
      const last = joined.at(-1);

      if (
        last !== undefined &&
        last.session === run.session &&
        last.to === previousEnd &&
        run.from === recorded.from &&
        run.from - last.to <= MAX_GAP_SECONDS * 1000
      ) {
        last.to = run.to;
        last.recorded += run.recorded;
      } else {
        joined.push(run);
      }
    }

    previousEnd = recorded.to;
  }

  return joined
    .filter(({ recorded }) => recorded >= MIN_SECONDS * 1000)
    .map(({ session, from, to }) => ({
      session,
      start: Temporal.Instant.fromEpochMilliseconds(from),
      end: Temporal.Instant.fromEpochMilliseconds(to),
    }));
}

/** Picks the event-row fields that `adjustNight` reads. */
export type ScoredEvent = Pick<EventRow, "ts" | "duration" | "type" | "source">;

type NightInputs = {
  /** Sets the machine's usage in minutes. */
  usage: number;
  ahiCheck: AhiOutcome;
  events: readonly ScoredEvent[];
  sessions: readonly Session[];
  samples: readonly SampleColumns[];
  disconnections: readonly Disconnection[];
};

/** Contains a night's adjusted AHI and what airway left out of it. */
export type AdjustedNight = {
  adjusted: AdjustedColumns | AllNull<AdjustedColumns>;
  /** Lists the adjustment that excluded each event, in the order of the events, or null. */
  excludedBy: (Adjustment | null)[];
  adjustments: Omit<AdjustmentRow, "night">[];
};

const NOT_ADJUSTED: AllNull<AdjustedColumns> = { adjusted_ahi: null, adjusted_usage: null };

// Returns true when the hose was off for at least half of the event's known time. Known time is the
// part of the event that has samples or is in a disconnection.
function isDisconnected(
  event: Range,
  recorded: readonly Range[],
  disconnections: readonly Range[],
): boolean {
  const off = measureInside(event, disconnections);
  const offRecorded = disconnections.reduce(
    (total, range) => total + measureInside(intersect(event, range), recorded),
    0,
  );
  const known = measureInside(event, recorded) + off - offRecorded;

  return off > 0 && 2 * off >= known;
}

/**
 * Excludes the machine's apneas that happened while the hose was off, and computes the night's
 * adjusted AHI, as docs/scoring.md describes. The adjusted index in tenths is 600 × events ÷
 * adjusted usage in minutes, rounded down. The division uses milliseconds, so both operands are
 * integers.
 *
 * Changes nothing on a night whose AHI check isn't `match`, because airway's events don't explain
 * the machine's AHI. The adjusted columns are null on that night, and when no usage is left.
 */
export function adjustNight(inputs: NightInputs): AdjustedNight {
  const { usage, ahiCheck, events, sessions } = inputs;

  if (ahiCheck !== AhiOutcome.Match) {
    return { adjusted: NOT_ADJUSTED, excludedBy: events.map(() => null), adjustments: [] };
  }

  const recorded = inputs.samples.map(getRecordedRange);
  const disconnections = inputs.disconnections.map(toRange);
  const excludedBy = events.map(({ ts, duration, type, source }) => {
    const from = ts.epochMilliseconds;

    return source === EventSource.Resmed &&
      AHI_EVENTS.has(type) &&
      duration !== null &&
      isDisconnected({ from, to: from + duration * 1000 }, recorded, disconnections)
      ? Adjustment.HoseDisconnected
      : null;
  });

  const excluded = excludedBy.filter((adjustment) => adjustment !== null).length;
  const offMs = sessions.reduce((total, session) => {
    const own = inputs.disconnections.filter((item) => item.session === session.session);

    return total + measureInside(toRange(session), own.map(toRange));
  }, 0);
  const usageMs = usage * 60_000 - offMs;
  const counted = events.filter(
    ({ type, source }, i) =>
      source === EventSource.Resmed && AHI_EVENTS.has(type) && excludedBy[i] === null,
  ).length;

  return {
    adjusted:
      usageMs > 0
        ? {
            adjusted_ahi: Math.floor((600 * 60_000 * counted) / usageMs) / 10,
            adjusted_usage: usageMs / 60_000,
          }
        : NOT_ADJUSTED,
    excludedBy,
    adjustments:
      excluded > 0 || offMs > 0
        ? [{ adjustment: Adjustment.HoseDisconnected, events: excluded, minutes: offMs / 60_000 }]
        : [],
  };
}
