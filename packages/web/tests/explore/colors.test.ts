import type { ResultColumn } from "@airway/contract/api/query";
import { describe, expect, it } from "vitest";
import { lineColor } from "../../src/explore/colors.ts";

const type: ResultColumn = { key: "b0", label: "type", kind: "enum" };
const hour: ResultColumn = { key: "b1", label: "hour_of_night", kind: "integer" };

describe("lineColor", () => {
  it("uses an event type's color when type is the only breakdown", () => {
    const group = { rank: 2, breakdowns: ["central_apnea"], totals: [] };

    expect(lineColor(group, [type])).toEqual({ kind: "event", event: "central" });
  });

  it("returns a series color that no event type uses when the event type has no event color", () => {
    const group = { rank: 3, breakdowns: ["arousal"], totals: [] };

    expect(lineColor(group, [type])).toEqual({ kind: "series", index: 5 });
  });

  it("uses a series color by rank when type is one of several breakdowns", () => {
    const group = { rank: 1, breakdowns: ["central_apnea", 3], totals: [] };

    expect(lineColor(group, [type, hour])).toEqual({ kind: "series", index: 0 });
  });
});
