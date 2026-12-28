import { AhiOutcome, EventType, FileChecksum } from "@airway/contract/derived/values";
import type { RuleSet } from "@airway/contract/profile";
import type {
  AdjustedColumns,
  DetailedNightRow,
  EventRow,
  FileRow,
  SessionTotals,
  SummaryNightRow,
} from "./rows.ts";
import { buildSessions, type Session, type Sessions } from "./sessions.ts";
import type { StrDay, UsedStrDay } from "./str.ts";

/** Picks the event-row fields that `buildNightRow` and `checkAhi` read. */
export type NightEvent = Pick<EventRow, "type" | "outside_mask_on">;

export const APNEAS: ReadonlySet<EventType> = new Set([
  EventType.ObstructiveApnea,
  EventType.CentralApnea,
  EventType.UnclassifiedApnea,
]);

/** Lists the event types that count toward the AHI. */
export const AHI_EVENTS: ReadonlySet<EventType> = new Set([...APNEAS, EventType.Hypopnea]);

/**
 * Describes the result of comparing the AHI that airway computes from the night's events with the
 * machine's AHI. Both values are in tenths.
 */
type AhiCheck =
  | { outcome: AhiOutcome.Match; tenths: number }
  | { outcome: AhiOutcome.Mismatch; computed: number; machine: number | null }
  | { outcome: AhiOutcome.NoUsage };

/**
 * Recomputes the night's AHI from the night's apneas and hypopneas, including those outside mask-on
 * time, and compares the result with STR.edf's AHI. airway's index in tenths is 600 × events ÷
 * usage, rounded down. Usage is in whole minutes, so the math stays in integers. The machine's AHI
 * is rounded to tenths to drop float noise. Returns `no_usage` when usage is 0 or missing.
 */
export function checkAhi(day: UsedStrDay, events: readonly NightEvent[]): AhiCheck {
  const usage = day.signals["usage"] ?? 0;

  if (usage <= 0) {
    return { outcome: AhiOutcome.NoUsage };
  }

  const scored = events.filter((event) => AHI_EVENTS.has(event.type)).length;
  const computed = Math.floor((600 * scored) / usage);
  const ahi = day.signals["ahi"] ?? null;
  const machine = ahi === null ? null : Math.round(ahi * 10);

  return computed === machine
    ? { outcome: AhiOutcome.Match, tenths: computed }
    : { outcome: AhiOutcome.Mismatch, computed, machine };
}

type NightInputs = {
  day: UsedStrDay;
  sessions: Pick<Sessions, "sessions" | "approximate">;
  events: readonly NightEvent[];
  ruleSet: RuleSet;
};

/**
 * `buildNightRow` returns the night's row and the full AHI check, which ingest logs on a mismatch.
 */
export type ScoredNight = {
  row: Omit<DetailedNightRow, "arrived_at" | "possibly_corrupted" | keyof AdjustedColumns>;
  ahi: AhiCheck;
};

/**
 * Returns true when one of the night's files:
 *
 * - doesn't match its `.crc`
 * - has a record whose Crc16 doesn't match
 * - failed `checkFileSize`
 *
 * `files` lists the night's BRP, PLD, and EVE files that ingest imported. `rejected` counts the
 * night's BRP, PLD, and EVE files that `checkFileSize` rejected.
 */
export function isPossiblyCorrupted(
  files: readonly Pick<FileRow, "checksum" | "bad_records">[],
  rejected: number,
): boolean {
  return (
    rejected > 0 ||
    files.some(
      ({ checksum, bad_records }) =>
        checksum === FileChecksum.Mismatch || (bad_records !== null && bad_records > 0),
    )
  );
}

// `sessions` and `longest_stretch` are both 0 on a night with no sessions.
const summarizeSessions = (sessions: readonly Session[]): SessionTotals => ({
  sessions: sessions.length,
  longest_stretch: Math.max(
    0,
    ...sessions.map(({ start, end }) => start.until(end).total("minutes")),
  ),
});

/** `zone` is the home time zone, and `ruleSetOf` returns a night's rule set. */
type SummaryOptions = {
  zone: string;
  ruleSetOf: (night: Temporal.PlainDate) => RuleSet;
};

/**
 * Builds a `nights` row for each day with usage. Ingest uses the row until it imports the day's
 * detail files. The row contains the machine's statistics, and every column that comes only from
 * detail files is null. `sessions` and `longest_stretch` are also null when STR.edf's list of mask-on
 * periods is empty or incomplete. The list has at most 10 periods.
 */
export function buildSummaryRows(
  days: readonly StrDay[],
  { zone, ruleSetOf }: SummaryOptions,
): SummaryNightRow[] {
  return days.flatMap((day): SummaryNightRow[] => {
    if (!day.used || (day.signals["usage"] ?? 0) <= 0) {
      return [];
    }

    const { sessions, approximate } = buildSessions({
      night: day.day,
      zone,
      maskOn: day.maskOn,
      maskOff: day.maskOff,
      maskEvents: day.maskEvents,
      segments: [],
    });

    return [
      {
        night: day.day,
        signals: day.signals,
        ...(approximate || sessions.length === 0
          ? { sessions: null, longest_stretch: null }
          : summarizeSessions(sessions)),
        expected_sessions: Math.floor(day.maskEvents / 2),
        session_count_approximate: approximate,
        obstructive_apneas: null,
        central_apneas: null,
        unclassified_apneas: null,
        hypopneas: null,
        arousals: null,
        events_outside_mask_on: null,
        ahi_check: null,
        rule_set: ruleSetOf(day.day),
        adjusted_ahi: null,
        adjusted_usage: null,
        possibly_corrupted: null,
        arrived_at: null,
      },
    ];
  });
}

/**
 * Builds a night's row from the night's STR.edf day, sessions, event rows, and rule set.
 * `longest_stretch` is the length of the longest session in minutes, or 0 on a night with no
 * sessions.
 */
export function buildNightRow({ day, sessions, events, ruleSet }: NightInputs): ScoredNight {
  const count = (type: EventType): number => events.filter((event) => event.type === type).length;
  const ahi = checkAhi(day, events);

  return {
    row: {
      night: day.day,
      signals: day.signals,
      ...summarizeSessions(sessions.sessions),
      expected_sessions: Math.floor(day.maskEvents / 2),
      session_count_approximate: sessions.approximate,
      obstructive_apneas: count(EventType.ObstructiveApnea),
      central_apneas: count(EventType.CentralApnea),
      unclassified_apneas: count(EventType.UnclassifiedApnea),
      hypopneas: count(EventType.Hypopnea),
      arousals: count(EventType.Arousal),
      events_outside_mask_on: events.filter((event) => event.outside_mask_on).length,
      ahi_check: ahi.outcome,
      rule_set: ruleSet,
    },
    ahi,
  };
}
