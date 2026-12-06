import { spec as anySpec } from "@airway/contract/query/arbitrary";
import { parseSpec } from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import { Granularity } from "@airway/contract/registry/define";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  autoStep,
  newQuery,
  setStep,
  stepChoices,
  switchDataset,
} from "../../src/explore/draft.ts";
import { querySpec } from "../support/results.ts";

describe("newQuery", () => {
  it("is a valid spec", () => {
    expect(parseSpec(newQuery()).isOk()).toBe(true);
  });
});

describe("switchDataset", () => {
  it("removes the clauses that the new dataset can't use and returns them in the query's order", () => {
    const events = querySpec({
      v: 1,
      dataset: "events",
      nights: { last: 30 },
      calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
      filters: [{ column: "duration", op: ">=", value: 10 }],
      breakdowns: ["type"],
      orders: [{ op: "P95", column: "duration" }],
      havings: [{ calculate_op: "COUNT", op: ">", value: 2 }],
    });

    const { spec, removed, resetStep } = switchDataset(events, "nights");

    expect(spec.dataset).toBe("nights");
    expect(spec.calculations).toStrictEqual([{ op: "COUNT" }]);
    expect(spec.havings).toStrictEqual(events.havings);
    expect(removed).toStrictEqual([
      { kind: "calculation", calculation: { op: "P95", column: "duration" } },
      { kind: "filter", filter: { column: "duration", op: ">=", value: 10 } },
      { kind: "breakdown", column: "type" },
      { kind: "order", order: { op: "P95", column: "duration", order: "descending" } },
    ]);
    expect(resetStep).toBeNull();
  });

  it("adds a COUNT when it removes every calculation, and removes the havings on removed calculations", () => {
    const sessions = querySpec({
      v: 1,
      dataset: "sessions",
      nights: { last: 7 },
      calculations: [{ op: "P95", column: "duration" }],
      havings: [{ calculate_op: "P95", column: "duration", op: ">", value: 60 }],
    });

    const { spec, removed } = switchDataset(sessions, "samples");

    expect(spec.calculations).toStrictEqual([{ op: "COUNT" }]);
    expect(spec.havings).toStrictEqual([]);
    expect(removed.map(({ kind }) => kind)).toStrictEqual(["calculation", "having"]);
  });

  it("sets the step to auto when the new dataset doesn't allow it, and returns the old step", () => {
    const sessions = querySpec({
      v: 1,
      dataset: "sessions",
      nights: { last: 7 },
      granularity: "15m",
    });

    const { spec, removed, resetStep } = switchDataset(sessions, "nights");

    expect(spec.granularity).toBe("auto");
    expect(resetStep).toBe("15m");
    expect(removed).toStrictEqual([]);
  });

  it("returns a spec that parseSpec accepts, for any spec and any dataset", () => {
    fc.assert(
      fc.property(anySpec, fc.constantFrom(...DATASETS), (spec, { name }) => {
        const switched = switchDataset(spec, name).spec;

        expect(parseSpec(switched).isOk()).toBe(true);
        expect(switched.dataset).toBe(name);
      }),
    );
  });
});

describe("stepChoices and autoStep", () => {
  it("offers Night, Week, and Month for nights", () => {
    const nights = querySpec({ v: 1, dataset: "nights", nights: { last: 30 } });

    expect(stepChoices(nights)).toStrictEqual(["night", "week", "month"]);
  });

  it("offers the steps that cover the range for a dataset with a 2 s grain", () => {
    const week = querySpec({ v: 1, dataset: "sessions", nights: { last: 7 } });

    expect(stepChoices(week)).toStrictEqual([
      "30s",
      "1m",
      "5m",
      "15m",
      "1h",
      "night",
      "week",
      "month",
    ]);
  });

  it("returns the step that auto picks", () => {
    const range = { from: "2026-09-04", to: "2026-12-02" };

    expect(autoStep(querySpec({ v: 1, dataset: "nights", nights: { last: 30 } }))).toBe("night");
    expect(autoStep(querySpec({ v: 1, dataset: "events", nights: { last: 1 } }))).toBe("5m");
    expect(autoStep(querySpec({ v: 1, dataset: "events", nights: range }))).toBe("night");
  });
});

describe("setStep", () => {
  it("sets a step, and removes the step for totals only", () => {
    const spec = newQuery();

    expect(setStep(spec, Granularity.Week).granularity).toBe("week");
    expect("granularity" in setStep(spec, "none")).toBe(false);
    expect(parseSpec(setStep(spec, "none")).isOk()).toBe(true);
  });
});
