import { STEP_GRANULARITIES, type SummaryRange } from "../api/summary.ts";
import { EventSource, EventType } from "../derived/values.ts";
import { Comparison, Membership } from "../registry/define.ts";
import { CalculationOp, DEFAULT_LIMIT, type QuerySpec } from "./spec.ts";

/** Lists the four event types that count toward the AHI. */
export const AHI_EVENT_TYPES = [
  EventType.ObstructiveApnea,
  EventType.CentralApnea,
  EventType.UnclassifiedApnea,
  EventType.Hypopnea,
] as const;

/** Resolves to one of the event types that count toward the AHI. */
type AhiEventType = (typeof AHI_EVENT_TYPES)[number];

/** Resolves to the events that the heatmap counts. `"all"` counts every AHI event type. */
export type HeatmapEvents = "all" | AhiEventType;

/**
 * Returns the builder spec that counts `events` per hour of night over `range`. The series has one
 * bucket per night, week, or month, depending on `range.step`, and one group per hour of night. The
 * spec counts only the machine's events (`source = resmed`), so airway's scored candidates don't
 * add to the counts.
 */
export function buildHeatmapSpec(events: HeatmapEvents, range: SummaryRange): QuerySpec {
  return {
    v: 2,
    dataset: "events",
    nights: { from: range.from.toString(), to: range.to.toString() },
    calculations: [{ op: CalculationOp.Count }],
    where: {
      and: [
        { column: "source", op: Comparison.Equal, value: EventSource.Resmed },
        events === "all"
          ? { column: "type", op: Membership.In, value: [...AHI_EVENT_TYPES] }
          : { column: "type", op: Comparison.Equal, value: events },
      ],
    },
    breakdowns: ["hour_of_night"],
    orders: [],
    havings: [],
    limit: DEFAULT_LIMIT,
    granularity: STEP_GRANULARITIES[range.step],
  };
}
