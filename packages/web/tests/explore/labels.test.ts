import type { ResultColumn } from "@airway/contract/api/query";
import { describe, expect, it } from "vitest";
import { groupLabel } from "../../src/explore/labels.ts";

const ZONE = "America/New_York";
const type: ResultColumn = { key: "b0", label: "type", kind: "enum" };
const hour: ResultColumn = { key: "b1", label: "hour_of_night", kind: "integer" };
const source: ResultColumn = { key: "b0", label: "source", kind: "enum" };

describe("groupLabel", () => {
  it("writes an event type as its name and joins the breakdown values", () => {
    const group = { rank: 1, breakdowns: ["central_apnea", 3], totals: [] };

    expect(groupLabel(group, [type, hour], ZONE)).toBe("Central apnea · 3");
  });

  it("writes another column's enum values as stored, and an empty value as (empty)", () => {
    const group = { rank: 1, breakdowns: ["resmed", null], totals: [] };

    expect(groupLabel(group, [source, hour], ZONE)).toBe("resmed · (empty)");
  });

  it("labels the one group of a query without breakdowns", () => {
    expect(groupLabel({ rank: 1, breakdowns: [], totals: [4] }, [], ZONE)).toBe("All rows");
  });
});
