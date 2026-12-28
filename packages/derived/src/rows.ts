// Defines one row type for each derived table, with fields named after the table's columns. The
// synthetic rows and the rows that ingest writes use these types, so both have the same shape.
// ddl.ts creates the tables.
import type {
  Adjustment,
  AhiOutcome,
  EventSource,
  EventType,
  FileChecksum,
  FileKind,
  SessionSource,
} from "@airway/contract/derived/values";
import type { RuleSet } from "@airway/contract/profile";

/**
 * Maps each machine-signal column's name to the column's value. The value is null when the machine
 * left the column empty.
 */
export type SignalValues = Readonly<Record<string, number | null>>;

export type DeviceRow = { serial: string; model: string };

type DailyUsageRow = { day: Temporal.PlainDate; usage: number };

export type SettingsChangeRow = {
  night: Temporal.PlainDate;
  setting: string;
  old_value: number | null;
  new_value: number | null;
};

/**
 * Lists the columns that `DetailedNightRow` and `SummaryNightRow` share. `signals` contains the
 * machine's STR.edf columns. airway computes the other columns.
 */
type NightBase = {
  night: Temporal.PlainDate;
  signals: SignalValues;
  expected_sessions: number;
  session_count_approximate: boolean;
  rule_set: RuleSet;
};

/** Lists the columns that come from the night's sessions. */
export type SessionTotals = { sessions: number; longest_stretch: number };

/** Lists the columns for the night's AHI and usage after airway's adjustments. */
export type AdjustedColumns = { adjusted_ahi: number; adjusted_usage: number };

/** Lists the columns that come only from detail files. */
type DetailColumns = {
  obstructive_apneas: number;
  central_apneas: number;
  unclassified_apneas: number;
  hypopneas: number;
  arousals: number;
  events_outside_mask_on: number;
  ahi_check: AhiOutcome;
  possibly_corrupted: boolean;
  arrived_at: Temporal.Instant;
};

/** Maps each column in `Columns` to null. */
export type AllNull<Columns> = { [Name in keyof Columns]: null };

/** Describes a night whose detail files were imported. */
export type DetailedNightRow = NightBase &
  SessionTotals &
  DetailColumns &
  (AdjustedColumns | AllNull<AdjustedColumns>);

/**
 * Describes a night that has only the machine's daily summary from STR.edf. The session totals are
 * null when STR.edf doesn't list every mask-on period.
 */
export type SummaryNightRow = NightBase &
  (SessionTotals | AllNull<SessionTotals>) &
  AllNull<DetailColumns & AdjustedColumns>;

export type NightRow = DetailedNightRow | SummaryNightRow;

/** Counts the events and the minutes of usage that one adjustment removed from a night. */
export type AdjustmentRow = {
  night: Temporal.PlainDate;
  adjustment: Adjustment;
  events: number;
  minutes: number;
};

export type FileRow = {
  path: string;
  kind: FileKind;
  night: Temporal.PlainDate | null;
  segment: number | null;
  size: number;
  sha256: string;
  ctime: Temporal.Instant;
  checksum: FileChecksum;
  /** Counts the records whose Crc16 doesn't match. It's null when ingest doesn't check the file's records. */
  bad_records: number | null;
};

export type SessionRow = {
  night: Temporal.PlainDate;
  session: number;
  ts: Temporal.Instant;
  ended_at: Temporal.Instant;
  source: SessionSource;
};

export type SegmentRow = {
  night: Temporal.PlainDate;
  segment: number;
  session: number;
  ts: Temporal.Instant;
  ended_at: Temporal.Instant;
};

export type EventRow = {
  night: Temporal.PlainDate;
  session: number | null;
  /** `ts` is the event's start, or the event's end when `duration` is null. */
  ts: Temporal.Instant;
  duration: number | null;
  type: EventType;
  label: string | null;
  source: EventSource;
  outside_mask_on: boolean;
  /** The adjustment that excluded the event from the adjusted AHI, or null when the event counts. */
  excluded_by: Adjustment | null;
};

/** Describes a stretch of time when the hose was off. */
export type DisconnectionRow = {
  night: Temporal.PlainDate;
  session: number;
  ts: Temporal.Instant;
  ended_at: Temporal.Instant;
};

/** `signals` has each PLD signal's value at `ts`. */
export type SampleRow = {
  night: Temporal.PlainDate;
  segment: number;
  session: number;
  ts: Temporal.Instant;
  signals: SignalValues;
};

export type BreathRow = {
  night: Temporal.PlainDate;
  segment: number;
  session: number;
  ts: Temporal.Instant;
  duration: number;
  /** `amplitude` is the breath's peak-to-trough flow. */
  amplitude: number;
  inspiratory_volume: number;
};

/**
 * Groups the rows of every derived table by table name. The type omits `meta` and
 * `period_percentiles` because a load computes their rows.
 */
export type DerivedRows = {
  device: DeviceRow[];
  daily_usage: DailyUsageRow[];
  settings_changes: SettingsChangeRow[];
  nights: NightRow[];
  files: FileRow[];
  sessions: SessionRow[];
  segments: SegmentRow[];
  events: EventRow[];
  disconnections: DisconnectionRow[];
  adjustments: AdjustmentRow[];
  samples: SampleRow[];
  breaths: BreathRow[];
};
