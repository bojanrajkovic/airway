import type { Cell, Group, ResultColumn } from "@airway/contract/api/query";
import { EventType } from "@airway/contract/derived/values";
import { Granularity } from "@airway/contract/registry/define";
import { formatCell } from "../lib/format.ts";

/** Maps each event type to the name that the explorer shows for it. */
export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  [EventType.ObstructiveApnea]: "Obstructive apnea",
  [EventType.CentralApnea]: "Central apnea",
  [EventType.UnclassifiedApnea]: "Unclassified apnea",
  [EventType.Hypopnea]: "Hypopnea",
  [EventType.Arousal]: "Arousal",
  [EventType.Other]: "Other",
};

/** Maps each step to its name in the results header, such as `Week` or `15m`. */
export const STEP_LABELS: Record<Granularity, string> = {
  [Granularity.TwoSeconds]: "2s",
  [Granularity.ThirtySeconds]: "30s",
  [Granularity.OneMinute]: "1m",
  [Granularity.FiveMinutes]: "5m",
  [Granularity.FifteenMinutes]: "15m",
  [Granularity.OneHour]: "1h",
  [Granularity.Night]: "Night",
  [Granularity.Week]: "Week",
  [Granularity.Month]: "Month",
};

/**
 * Maps each step to the period that a chart's heading shows, such as `week` in `events per week`.
 */
export const STEP_PERIODS: Record<Granularity, string> = {
  [Granularity.TwoSeconds]: "2 seconds",
  [Granularity.ThirtySeconds]: "30 seconds",
  [Granularity.OneMinute]: "minute",
  [Granularity.FiveMinutes]: "5 minutes",
  [Granularity.FifteenMinutes]: "15 minutes",
  [Granularity.OneHour]: "hour",
  [Granularity.Night]: "night",
  [Granularity.Week]: "week",
  [Granularity.Month]: "month",
};

const isEventType = (value: string): value is EventType =>
  Object.values<string>(EventType).includes(value);

/**
 * Returns a breakdown value as text. A value from the events dataset's `type` column becomes the
 * event type's name, such as `Obstructive apnea`, and null becomes `(empty)`.
 */
export function breakdownLabel(cell: Cell, column: ResultColumn, zone: string): string {
  if (cell === null) {
    return "(empty)";
  }

  if (column.label === "type" && typeof cell === "string" && isEventType(cell)) {
    return EVENT_TYPE_LABELS[cell];
  }

  return formatCell(cell, column.unit, zone);
}

/**
 * Joins a group's breakdown values with ` · ` into a label, such as `Obstructive apnea · 3`. A
 * query without breakdowns has one group, labeled `All rows`.
 */
export function groupLabel(group: Group, breakdowns: ResultColumn[], zone: string): string {
  if (breakdowns.length === 0) {
    return "All rows";
  }

  return breakdowns
    .map((column, index) => breakdownLabel(group.breakdowns[index] ?? null, column, zone))
    .join(" · ");
}
