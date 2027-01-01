import { describe, expect, it } from "vitest";
import { SummaryStep } from "../../src/api/summary.ts";
import { EventSource, EventType } from "../../src/derived/values.ts";
import { listFilters } from "../../src/query/condition.ts";
import { AHI_EVENT_TYPES, buildHeatmapSpec, type HeatmapEvents } from "../../src/query/heatmap.ts";
import { parseSpec } from "../../src/query/spec.ts";

const RANGE = {
  step: SummaryStep.Night,
  from: Temporal.PlainDate.from("2030-01-01"),
  to: Temporal.PlainDate.from("2030-03-31"),
};
const EVERY: HeatmapEvents[] = ["all", ...AHI_EVENT_TYPES];

describe("buildHeatmapSpec", () => {
  it.for(EVERY)("counts only the machine's events for %s", (events) => {
    expect(listFilters(buildHeatmapSpec(events, RANGE).where)).toContainEqual({
      column: "source",
      op: "=",
      value: EventSource.Resmed,
    });
  });

  it.for(EVERY)("returns a spec that parseSpec accepts for %s", (events) => {
    const spec = buildHeatmapSpec(events, RANGE);

    expect(parseSpec(spec)).toEqual({ kind: "parsed", spec });
  });

  it('counts the four AHI event types for "all"', () => {
    expect(listFilters(buildHeatmapSpec("all", RANGE).where)).toContainEqual({
      column: "type",
      op: "in",
      value: [
        EventType.ObstructiveApnea,
        EventType.CentralApnea,
        EventType.UnclassifiedApnea,
        EventType.Hypopnea,
      ],
    });
  });

  it("counts only the event type it's given", () => {
    expect(listFilters(buildHeatmapSpec(EventType.Hypopnea, RANGE).where)).toContainEqual({
      column: "type",
      op: "=",
      value: EventType.Hypopnea,
    });
  });

  it("counts events per night and hour of night over the range", () => {
    const spec = buildHeatmapSpec("all", RANGE);

    expect(spec).toMatchObject({
      dataset: "events",
      nights: { from: "2030-01-01", to: "2030-03-31" },
      calculations: [{ op: "COUNT" }],
      breakdowns: ["hour_of_night"],
      granularity: "night",
    });
  });

  it.for(Object.values(SummaryStep))("sets the granularity to the range's step, %s", (step) => {
    expect(buildHeatmapSpec("all", { ...RANGE, step }).granularity).toBe(step);
  });
});
