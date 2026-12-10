import type { Snapshot } from "@airway/contract/api/procedures";
import type { ResultColumn } from "@airway/contract/api/query";

const RAN_AT = Temporal.Instant.from("2026-12-02T14:14:00Z");
const TYPE: ResultColumn = { key: "b0", label: "type", kind: "enum" };
const COUNT: ResultColumn = { key: "c0", label: "COUNT", kind: "integer" };
const DURATION: ResultColumn = {
  key: "c1",
  label: "AVG(duration)",
  kind: "number",
  unit: { unit: "s", decimals: 1 },
};

/**
 * Returns a synthetic snapshot that stores `result`, with `derived_version` 1 and a run time of
 * Dec 2, 2026.
 */
const snapshot = (result: Omit<Snapshot["result"], "truncated">): Snapshot => ({
  derivedVersion: 1,
  ranAt: RAN_AT,
  result: { ...result, truncated: false },
});

/** Holds a synthetic snapshot of events by type, with no time column. */
export const GROUPS_SNAPSHOT = snapshot({
  columns: [TYPE, COUNT, DURATION],
  rows: [
    ["hypopnea", 1204, 14.25],
    ["central_apnea", 312, 11.5],
    ["obstructive_apnea", 87, 21.5],
    ["rera", 9, null],
  ],
});

/** Holds a synthetic snapshot of events per night for four nights, with no breakdown. */
export const NIGHTS_SNAPSHOT = snapshot({
  columns: [{ key: "bucket", label: "Night", kind: "date" }, COUNT, DURATION],
  rows: [
    ["2026-11-28", 31, 13.5],
    ["2026-11-29", 24, 12.25],
    ["2026-11-30", 40, 15],
    ["2026-12-01", 28, 13],
  ],
});

/** Holds a synthetic snapshot of events per hour and type, so each hour has two rows. */
export const HOURS_BY_TYPE_SNAPSHOT = snapshot({
  columns: [{ key: "bucket", label: "Time", kind: "timestamp" }, TYPE, COUNT],
  rows: [
    ["2026-12-02T03:00:00Z", "hypopnea", 6],
    ["2026-12-02T03:00:00Z", "central_apnea", 1],
    ["2026-12-02T04:00:00Z", "hypopnea", 9],
    ["2026-12-02T04:00:00Z", "central_apnea", 2],
  ],
});
