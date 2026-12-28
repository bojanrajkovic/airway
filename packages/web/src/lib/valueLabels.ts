import {
  Adjustment,
  AhiOutcome,
  EventSource,
  EventType,
  SessionSource,
} from "@airway/contract/derived/values";
import { RuleSet } from "@airway/contract/profile";

type NamedValue = Adjustment | EventType | EventSource | SessionSource | AhiOutcome | RuleSet;

// Maps each value of a fixed-value column to the name that the app shows for it. Each value
// belongs to one column, so one map covers every column.
const VALUE_LABELS: Record<NamedValue, string> = {
  [EventType.ObstructiveApnea]: "Obstructive apnea",
  [EventType.CentralApnea]: "Central apnea",
  [EventType.UnclassifiedApnea]: "Unclassified apnea",
  [EventType.Hypopnea]: "Hypopnea",
  [EventType.Arousal]: "Arousal",
  [EventType.Other]: "Other",
  [EventSource.Resmed]: "Machine",
  [EventSource.AirwayCandidate]: "Airway candidate",
  [Adjustment.HoseDisconnected]: "Hose disconnected",
  [SessionSource.Str]: "Machine",
  [SessionSource.Derived]: "Recording files",
  [AhiOutcome.Match]: "Match",
  [AhiOutcome.Mismatch]: "Mismatch",
  [AhiOutcome.NoUsage]: "No usage",
  [RuleSet.Pediatric]: "Pediatric",
  [RuleSet.Adult]: "Adult",
};

const isNamed = (value: string): value is NamedValue => Object.hasOwn(VALUE_LABELS, value);

/**
 * Returns the name that the app shows for a value of a fixed-value column, such as
 * `Obstructive apnea` for `obstructive_apnea`. Returns any other value unchanged.
 */
export function formatValueLabel(value: string): string {
  return isNamed(value) ? VALUE_LABELS[value] : value;
}
