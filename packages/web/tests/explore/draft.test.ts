import { spec as anySpec } from "@airway/contract/query/arbitrary";
import {
  CalculationOp,
  LIMITS,
  parseSpec,
  type QuerySpec,
  type SpecParsed,
  type SpecRejected,
} from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import { Comparison, Granularity } from "@airway/contract/registry/define";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  getAutoStep,
  listBreakdownChoices,
  listColumnChoices,
  toFixedRange,
  createQuery,
  toNightDates,
  listOperationChoices,
  listOrderChoices,
  removeBreakdown,
  removeCalculation,
  setBreakdown,
  setCalculation,
  setFilter,
  setHaving,
  setNights,
  setStep,
  listStepChoices,
  switchDataset,
} from "../../src/explore/draft.ts";
import { querySpec } from "../support/results.ts";

/** Returns `edited`, or throws an error with the issues when `parseSpec` rejected the edit. */
function parsed<T extends SpecParsed>(edited: T | SpecRejected): T {
  if (edited.kind === "rejected") {
    throw new Error(JSON.stringify(edited.issues));
  }

  return edited;
}

describe("createQuery", () => {
  it("is a valid spec", () => {
    expect(parseSpec(createQuery()).kind).toBe("parsed");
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

  it("returns a spec that parseSpec accepts, for any spec and any dataset", async () => {
    await fc.assert(
      fc.property(anySpec, fc.constantFrom(...DATASETS), (spec, { name }) => {
        const switched = switchDataset(spec, name).spec;

        expect(parseSpec(switched).kind).toBe("parsed");
        expect(switched.dataset).toBe(name);
      }),
    );
  });
});

describe("listStepChoices and getAutoStep", () => {
  it("offers Night, Week, and Month for nights", () => {
    const nights = querySpec({ v: 1, dataset: "nights", nights: { last: 30 } });

    expect(listStepChoices(nights)).toStrictEqual(["night", "week", "month"]);
  });

  it("offers the steps that cover the range for a dataset with a 2 s grain", () => {
    const week = querySpec({ v: 1, dataset: "sessions", nights: { last: 7 } });

    expect(listStepChoices(week)).toStrictEqual([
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

    expect(getAutoStep(querySpec({ v: 1, dataset: "nights", nights: { last: 30 } }))).toBe("night");
    expect(getAutoStep(querySpec({ v: 1, dataset: "events", nights: { last: 1 } }))).toBe("5m");
    expect(getAutoStep(querySpec({ v: 1, dataset: "events", nights: range }))).toBe("night");
  });
});

describe("setStep", () => {
  it("sets a step, and removes the step for totals only", () => {
    const spec = createQuery();

    expect(setStep(spec, Granularity.Week).granularity).toBe("week");
    expect("granularity" in setStep(spec, "none")).toBe(false);
    expect(parseSpec(setStep(spec, "none")).kind).toBe("parsed");
  });
});

/** Returns a query on events with an order and a having on each calculation, and two breakdowns. */
const eventsQuery = (): QuerySpec =>
  querySpec({
    v: 1,
    dataset: "events",
    nights: { last: 30 },
    calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
    breakdowns: ["type", "source"],
    orders: [
      { op: "P95", column: "duration", order: "ascending" },
      { column: "type" },
      { op: "COUNT" },
    ],
    havings: [
      { calculate_op: "P95", column: "duration", op: ">", value: 10 },
      { calculate_op: "COUNT", op: ">", value: 2 },
    ],
  });

type Edit = { spec: QuerySpec; index: number };

/** Generates a spec and an index into its `field` list. When the list has room, the index can also be one past the last clause. */
const specAndIndex = (field: "calculations" | "breakdowns"): fc.Arbitrary<Edit> =>
  anySpec.chain((spec) =>
    fc.record({
      spec: fc.constant(spec),
      index: fc.nat({ max: Math.min(spec[field].length, LIMITS[field] - 1) }),
    }),
  );

describe("setCalculation", () => {
  it("replaces a calculation, and the order and the having on it name the new calculation", () => {
    const changed = parsed(
      setCalculation(eventsQuery(), 1, {
        op: CalculationOp.Avg,
        column: "duration",
      }),
    ).spec;

    expect(changed.calculations).toStrictEqual([
      { op: "COUNT" },
      { op: "AVG", column: "duration" },
    ]);
    expect(changed.orders).toStrictEqual([
      { op: "AVG", column: "duration", order: "ascending" },
      { column: "type", order: "descending" },
      { op: "COUNT", order: "descending" },
    ]);
    expect(changed.havings).toStrictEqual([
      { calculate_op: "AVG", column: "duration", op: ">", value: 10 },
      { calculate_op: "COUNT", op: ">", value: 2 },
    ]);
  });

  it("removes a having whose value can't be compared with the new calculation", () => {
    const latest = querySpec({
      v: 1,
      dataset: "events",
      nights: { last: 30 },
      calculations: [{ op: "MAX", column: "night" }],
      havings: [{ calculate_op: "MAX", column: "night", op: ">", value: "2026-06-01" }],
    });

    const changed = parsed(setCalculation(latest, 0, { op: CalculationOp.Count })).spec;

    expect(changed.calculations).toStrictEqual([{ op: "COUNT" }]);
    expect(changed.havings).toStrictEqual([]);
  });

  it("adds a calculation when the index is one past the last", () => {
    const added = parsed(
      setCalculation(eventsQuery(), 2, {
        op: CalculationOp.Max,
        column: "duration",
      }),
    ).spec;

    expect(added.calculations.at(-1)).toStrictEqual({ op: "MAX", column: "duration" });
    expect(added.calculations).toHaveLength(3);
    expect(added.orders).toStrictEqual(eventsQuery().orders);
  });

  it("returns the contract's issue for a calculation that the query already has", () => {
    const edited = setCalculation(eventsQuery(), 1, { op: CalculationOp.Count });

    expect(edited.kind === "rejected" && edited.issues).toContainEqual({
      path: "calculations[1]",
      message: "COUNT is already in calculations",
    });
  });

  it("returns a valid spec for any operation and column from the choice lists", async () => {
    const edit = specAndIndex("calculations").chain(({ spec, index }) =>
      fc.constantFrom(...listOperationChoices(spec, index)).chain((op) =>
        fc.record({
          spec: fc.constant(spec),
          index: fc.constant(index),
          next:
            op === CalculationOp.Count
              ? fc.constant({ op })
              : fc
                  .constantFrom(...listColumnChoices(spec, index, op))
                  .map(({ name }) => ({ op, column: name })),
        }),
      ),
    );

    await fc.assert(
      fc.property(edit, ({ spec, index, next }) => {
        expect(setCalculation(spec, index, next).kind).toBe("parsed");
      }),
    );
  });
});

describe("removeCalculation", () => {
  it("removes a calculation and the order and the having that name it", () => {
    const removed = removeCalculation(eventsQuery(), 1);

    expect(removed.calculations).toStrictEqual([{ op: "COUNT" }]);
    expect(removed.orders).toStrictEqual([
      { column: "type", order: "descending" },
      { op: "COUNT", order: "descending" },
    ]);
    expect(removed.havings).toStrictEqual([{ calculate_op: "COUNT", op: ">", value: 2 }]);
  });

  it("leaves a COUNT when it removes the only calculation", () => {
    const longest = querySpec({
      v: 1,
      dataset: "events",
      nights: { last: 30 },
      calculations: [{ op: "MAX", column: "duration" }],
      orders: [{ op: "MAX", column: "duration" }],
    });

    const removed = removeCalculation(longest, 0);

    expect(removed.calculations).toStrictEqual([{ op: "COUNT" }]);
    expect(removed.orders).toStrictEqual([]);
  });

  it("returns a valid spec for any spec and any of its calculations", async () => {
    await fc.assert(
      fc.property(anySpec, fc.nat({ max: LIMITS.calculations - 1 }), (spec, index) => {
        expect(parseSpec(removeCalculation(spec, index)).kind).toBe("parsed");
      }),
    );
  });
});

describe("setBreakdown and removeBreakdown", () => {
  it("replaces a breakdown, and the order on it sorts by the new column", () => {
    const changed = parsed(setBreakdown(eventsQuery(), 0, "session")).spec;

    expect(changed.breakdowns).toStrictEqual(["session", "source"]);
    expect(changed.orders[1]).toStrictEqual({ column: "session", order: "descending" });
  });

  it("adds a breakdown when the index is one past the last", () => {
    const added = parsed(setBreakdown(eventsQuery(), 2, "session")).spec;

    expect(added.breakdowns).toStrictEqual(["type", "source", "session"]);
  });

  it("returns the contract's issue for a fourth breakdown", () => {
    const three = parsed(setBreakdown(eventsQuery(), 2, "session")).spec;

    expect(setBreakdown(three, 3, "hour_of_night").kind).toBe("rejected");
  });

  it("removes a breakdown and the order that sorts by it", () => {
    const removed = removeBreakdown(eventsQuery(), 0);

    expect(removed.breakdowns).toStrictEqual(["source"]);
    expect(removed.orders).toStrictEqual([
      { op: "P95", column: "duration", order: "ascending" },
      { op: "COUNT", order: "descending" },
    ]);
    expect(removed.havings).toStrictEqual(eventsQuery().havings);
  });

  it("returns a valid spec for any column from the choice list, and for any removal", async () => {
    await fc.assert(
      fc.property(specAndIndex("breakdowns"), fc.nat(), ({ spec, index }, pick) => {
        const choices = listBreakdownChoices(spec, index);
        const column = choices[pick % Math.max(choices.length, 1)];

        if (column !== undefined) {
          expect(setBreakdown(spec, index, column.name).kind).toBe("parsed");
        }

        expect(parseSpec(removeBreakdown(spec, index)).kind).toBe("parsed");
      }),
    );
  });
});

describe("setHaving", () => {
  it("adds a having after the last one, and replaces the having at an index", () => {
    const spec = eventsQuery();
    const added = parsed(
      setHaving(spec, 2, {
        calculate_op: CalculationOp.Count,
        op: Comparison.LessThan,
        value: 50,
      }),
    ).spec;
    const replaced = parsed(
      setHaving(spec, 0, {
        calculate_op: CalculationOp.P95,
        column: "duration",
        op: Comparison.GreaterOrEqual,
        value: 20,
      }),
    ).spec;

    expect(added.havings).toStrictEqual([
      ...spec.havings,
      { calculate_op: "COUNT", op: "<", value: 50 },
    ]);
    expect(replaced.havings).toStrictEqual([
      { calculate_op: "P95", column: "duration", op: ">=", value: 20 },
      { calculate_op: "COUNT", op: ">", value: 2 },
    ]);
  });

  it("returns the contract's issue when the value is the wrong kind for the calculation", () => {
    const edited = setHaving(eventsQuery(), 2, {
      calculate_op: CalculationOp.Count,
      op: Comparison.GreaterThan,
      value: "2026-12-01",
    });

    expect(edited).toMatchObject({ kind: "rejected", issues: [{ path: "havings[2].value" }] });
  });
});

describe("setFilter", () => {
  const filtered = (filters: unknown[]): QuerySpec =>
    querySpec({
      v: 1,
      dataset: "events",
      nights: { last: 30 },
      filters,
      filter_combination: "OR",
    });
  const duration = { column: "duration", op: Comparison.GreaterOrEqual, value: 10 };
  const type = { column: "type", op: Comparison.Equal, value: "hypopnea" };
  const hour = { column: "hour_of_night", op: Comparison.LessThan, value: 4 };

  it("sets AND when it adds a query's second filter, even when the draft was set to OR", () => {
    const next = parsed(setFilter(filtered([duration]), 1, type)).spec;

    expect(next.filters).toHaveLength(2);
    expect(next.filter_combination).toBe("AND");
  });

  it("keeps OR when it adds a third filter or replaces one of two", () => {
    const two = filtered([duration, type]);

    expect(parsed(setFilter(two, 2, hour)).spec.filter_combination).toBe("OR");
    expect(parsed(setFilter(two, 1, hour)).spec.filter_combination).toBe("OR");
  });
});

describe("choice lists", () => {
  const names = (columns: readonly { name: string }[]): string[] => columns.map(({ name }) => name);

  it("lists, for a percentile, only the metric columns that no other calculation uses with it", () => {
    const spec = eventsQuery();

    expect(names(listColumnChoices(spec, 1, CalculationOp.P95))).toStrictEqual(["duration"]);
    expect(names(listColumnChoices(spec, 2, CalculationOp.P95))).toStrictEqual([]);
    expect(names(listColumnChoices(spec, 2, CalculationOp.Min))).toStrictEqual([
      "night",
      "ts",
      "session",
      "hour_of_night",
      "duration",
    ]);
  });

  it("lists every operation except COUNT and P95 for a new calculation when the query has both", () => {
    const spec = eventsQuery();
    const taken: CalculationOp[] = [CalculationOp.Count, CalculationOp.P95];

    expect(listOperationChoices(spec, 2)).toStrictEqual(
      Object.values(CalculationOp).filter((op) => !taken.includes(op)),
    );
    expect(listOperationChoices(spec, 0)).toContain(CalculationOp.Count);
  });

  it("lists the dimension and date columns that no other breakdown uses", () => {
    expect(names(listBreakdownChoices(eventsQuery(), 0))).toStrictEqual([
      "night",
      "session",
      "hour_of_night",
      "type",
      "outside_mask_on",
    ]);
  });

  it("lists the calculations and breakdowns that no other order sorts by", () => {
    const spec = eventsQuery();

    expect(listOrderChoices(spec, 3)).toStrictEqual([{ column: "source" }]);
    expect(listOrderChoices(spec, 1)).toStrictEqual([{ column: "type" }, { column: "source" }]);
  });
});

describe("toNightDates", () => {
  const lastNight = Temporal.PlainDate.from("2026-12-02");

  it("ends the most recent n nights at last night", () => {
    const { from, to } = toNightDates({ last: 30 }, lastNight);

    expect([from.toString(), to.toString()]).toEqual(["2026-11-03", "2026-12-02"]);
  });

  it("returns a fixed range's two dates", () => {
    const { from, to } = toNightDates({ from: "2026-10-01", to: "2026-10-14" }, lastNight);

    expect([from.toString(), to.toString()]).toEqual(["2026-10-01", "2026-10-14"]);
  });
});

describe("setNights", () => {
  const samples = querySpec({
    v: 1,
    dataset: "samples",
    nights: { last: 7 },
    granularity: "30s",
  });

  it("keeps a step that can cover the new range", () => {
    const ranged = parsed(setNights(samples, { last: 3 }));

    expect(ranged.spec.nights).toEqual({ last: 3 });
    expect(ranged.spec.granularity).toBe(Granularity.ThirtySeconds);
    expect(ranged.resetStep).toBeNull();
  });

  it("replaces a step that can't cover the new range with auto and returns the replaced step", () => {
    const ranged = parsed(setNights(samples, { last: 30 }));

    expect(ranged.spec.granularity).toBe("auto");
    expect(ranged.resetStep).toBe(Granularity.ThirtySeconds);
  });

  it("keeps a query without a step as it is", () => {
    const totals = querySpec({ v: 1, dataset: "samples", nights: { last: 7 } });
    const ranged = parsed(setNights(totals, { last: 90 }));

    expect(ranged.spec.granularity).toBeUndefined();
    expect(ranged.resetStep).toBeNull();
  });

  it("returns the contract's issue for a range that ends before it starts", () => {
    expect(setNights(samples, { from: "2026-12-02", to: "2026-12-01" }).kind).toBe("rejected");
  });
});

describe("toFixedRange", () => {
  const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
  const imported = { first: date("2026-10-24"), last: date("2026-12-02") };

  it("moves a first date before the imported nights to the first imported night", () => {
    expect(toFixedRange({ from: date("2026-09-04"), to: date("2026-12-02") }, imported)).toEqual({
      from: "2026-10-24",
      to: "2026-12-02",
    });
  });

  it("returns the last imported night for a range after the imported nights", () => {
    expect(toFixedRange({ from: date("2026-12-10"), to: date("2026-12-16") }, imported)).toEqual({
      from: "2026-12-02",
      to: "2026-12-02",
    });
  });

  it("returns the dates unchanged when nothing is imported", () => {
    expect(toFixedRange({ from: date("2026-09-04"), to: date("2026-12-02") }, null)).toEqual({
      from: "2026-09-04",
      to: "2026-12-02",
    });
  });
});
