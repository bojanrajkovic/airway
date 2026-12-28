// Each enum lists the values that one text column accepts. `@airway/derived/ddl` builds the tables'
// CHECK constraints from these enums.

/** Lists the outcomes of comparing a night's event count with the machine's AHI. */
export enum AhiOutcome {
  Match = "match",
  Mismatch = "mismatch",
  NoUsage = "no_usage",
}

/**
 * Lists the sources that a session can come from. A `str` session comes from a mask-on and mask-off pair in
 * STR.edf. A `derived` session comes from BRP files.
 */
export enum SessionSource {
  Str = "str",
  Derived = "derived",
}

export enum EventType {
  ObstructiveApnea = "obstructive_apnea",
  CentralApnea = "central_apnea",
  UnclassifiedApnea = "unclassified_apnea",
  Hypopnea = "hypopnea",
  Arousal = "arousal",
  Other = "other",
}

/** Maps each event type that the machine scores to its label in EVE files. */
export const EVENT_LABELS: Readonly<Record<Exclude<EventType, EventType.Other>, string>> = {
  [EventType.ObstructiveApnea]: "Obstructive Apnea",
  [EventType.CentralApnea]: "Central Apnea",
  [EventType.UnclassifiedApnea]: "Apnea",
  [EventType.Hypopnea]: "Hypopnea",
  [EventType.Arousal]: "Arousal",
};

export enum EventSource {
  Resmed = "resmed",
  AirwayCandidate = "airway_candidate",
}

/** Lists the reasons that airway excludes an event from a night's adjusted AHI. */
export enum Adjustment {
  HoseDisconnected = "hose_disconnected",
}

export enum FileKind {
  Brp = "brp",
  Pld = "pld",
  Eve = "eve",
  Str = "str",
  Identification = "identification",
  Crc = "crc",
}

/**
 * Lists the results of comparing a file with its `.crc` file. `Unchecked` means the file has no
 * `.crc`, or ingest doesn't read the file.
 */
export enum FileChecksum {
  Match = "match",
  Mismatch = "mismatch",
  Unchecked = "unchecked",
}

/**
 * The `setting` of the `settings_changes` row that marks the first used day on another machine. The
 * row's `old_value` and `new_value` are null.
 */
export const MACHINE_SETTING = "machine";

export enum Period {
  Week = "week",
  Month = "month",
}

/** Lists the sample signals that airway stores weekly and monthly percentiles for. */
export enum PercentileSignal {
  Leak = "leak",
  MaskPressure = "mask_pressure",
}
