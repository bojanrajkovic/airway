import { describe, expect, it } from "vitest";
import { toAllGroupsSpec } from "../../src/explore/queries.ts";
import { querySpec } from "../support/results.ts";

describe("toAllGroupsSpec", () => {
  const spec = querySpec({
    v: 1,
    dataset: "events",
    nights: { from: "2026-09-04", to: "2026-12-02" },
    filters: [{ column: "duration", op: ">=", value: 10 }],
    calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
    breakdowns: ["type"],
    havings: [{ calculate_op: "COUNT", op: ">", value: 5 }],
    orders: [{ op: "P95", column: "duration", order: "ascending" }],
    granularity: "week",
    limit: 12,
  });

  it("drops the breakdowns, havings, orders, and step", () => {
    const total = toAllGroupsSpec(spec);

    expect(total).toMatchObject({ breakdowns: [], havings: [], orders: [] });
    expect(total).not.toHaveProperty("granularity");
  });

  it("keeps the nights, filters, calculations, and limit", () => {
    const { nights, filters, calculations, limit } = toAllGroupsSpec(spec);

    expect({ nights, filters, calculations, limit }).toEqual({
      nights: spec.nights,
      filters: spec.filters,
      calculations: spec.calculations,
      limit: spec.limit,
    });
  });
});
