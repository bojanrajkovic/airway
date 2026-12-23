import * as fc from "fast-check";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import {
  AGENT_HINT,
  AGENT_ROW_LIMIT,
  createAgentInput,
  capForAgent,
  type AgentCell,
} from "../../src/api/agent.ts";
import { Instant, InstantString, PlainDate, PlainDateString } from "../../src/dates.ts";

const rowsOf = (count: number): AgentCell[][] =>
  Array.from({ length: count }, (_, index) => [index, "2031-03-01"]);
/** Counts the characters in the JSON for `rows`, minus the two outer brackets. */
const lengthOf = (rows: readonly (readonly AgentCell[])[]): number =>
  Math.max(0, JSON.stringify(rows).length - 2);

describe("capForAgent", () => {
  it("leaves a short result alone", () => {
    const rows = rowsOf(AGENT_ROW_LIMIT);

    expect(capForAgent(rows, 25_000)).toEqual({ rows, truncated: false });
  });

  it("cuts at the row limit and adds the hint for getting the rest", () => {
    const rows = rowsOf(AGENT_ROW_LIMIT + 1);

    expect(capForAgent(rows, 25_000)).toEqual({
      rows: rows.slice(0, AGENT_ROW_LIMIT),
      truncated: true,
      hint: AGENT_HINT,
    });
  });

  it("cuts before the row limit when the rows exceed the character budget", () => {
    const rows = [["a".repeat(10)], ["b".repeat(10)], ["c".repeat(10)]];
    // Each row is 14 characters, and two rows with their comma are 29.
    const { rows: kept, truncated } = capForAgent(rows, 29);

    expect(kept).toEqual(rows.slice(0, 2));
    expect(truncated).toBe(true);
    expect(capForAgent(rows, 28).rows).toEqual(rows.slice(0, 1));
  });

  it("keeps as many whole rows from the start as fit in the budget", async () => {
    const cell = fc.oneof(fc.integer(), fc.string(), fc.boolean(), fc.constant(null));
    const rows = fc.array(fc.array(cell, { maxLength: 5 }), { maxLength: 300 });

    await fc.assert(
      fc.property(rows, fc.nat(4000), (all, budget) => {
        const { rows: kept, truncated } = capForAgent(all, budget);
        const next = all.slice(0, kept.length + 1);

        expect(kept).toEqual(all.slice(0, kept.length));
        expect(lengthOf(kept)).toBeLessThanOrEqual(budget);
        expect(truncated).toBe(kept.length < all.length);
        expect(!truncated || kept.length === AGENT_ROW_LIMIT || lengthOf(next) > budget).toBe(true);
      }),
    );
  });
});

describe("createAgentInput", () => {
  const Range = z
    .strictObject({ firstNight: PlainDate, startsAt: Instant.optional(), label: z.string() })
    .refine(({ label }) => label !== "bad", { path: ["label"], error: "is bad" });
  const input = createAgentInput(Range, {
    firstNight: PlainDateString,
    startsAt: InstantString.optional(),
  });

  it("takes snake_case strings and returns the contract's camelCase Temporal values", () => {
    expect(
      input.parse({
        first_night: "2030-01-15",
        starts_at: "2030-01-15T22:30:00-05:00",
        label: "x",
      }),
    ).toEqual({
      firstNight: Temporal.PlainDate.from("2030-01-15"),
      startsAt: Temporal.Instant.from("2030-01-16T03:30:00Z"),
      label: "x",
    });
  });

  it("has the contract schema's output type and rejects a missing Temporal field or an unknown key in fields", () => {
    expectTypeOf<z.output<typeof input>>().toEqualTypeOf<z.output<typeof Range>>();
    // @ts-expect-error -- firstNight takes a Temporal.PlainDate, which JSON can't represent
    createAgentInput(Range, { startsAt: InstantString.optional() });
    // @ts-expect-error -- startAt isn't a field of Range
    createAgentInput(Range, { firstNight: PlainDateString, startAt: InstantString.optional() });
  });

  it("runs the contract schema's checks", () => {
    expect(
      input.safeParse({ first_night: "2030-01-15", label: "bad" }).error?.issues[0],
    ).toMatchObject({ path: ["label"], message: "is bad" });
  });

  it("rejects camelCase keys", () => {
    expect(input.safeParse({ firstNight: "2030-01-15", label: "x" }).success).toBe(false);
  });

  it("publishes snake_case names and string dates as JSON Schema", () => {
    expect(z.toJSONSchema(input, { io: "input" })).toMatchObject({
      properties: {
        first_night: { type: "string", format: "date" },
        starts_at: { type: "string", format: "date-time" },
        label: { type: "string" },
      },
      required: ["first_night", "label"],
      additionalProperties: false,
    });
  });
});
