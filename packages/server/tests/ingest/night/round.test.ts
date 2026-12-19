import { round } from "@airway/contract/registry/units";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { roundAll } from "../../../src/ingest/night/round.ts";

describe("roundAll", () => {
  // Two ways of rounding disagree on values at or near a half of the last kept decimal place, so
  // the generator includes them.
  const anyValue = fc.oneof(
    fc.double(),
    fc.integer({ min: -4_000_000, max: 4_000_000 }).map((n) => n / 20_000),
    fc.constantFrom(0, -0, Number.NaN, Infinity, -Infinity, 1.005, -1.005, 2.5e-9, -2.5e-9),
  );

  it("returns the same bits as `round` for each value", async () => {
    await fc.assert(
      fc.property(
        // simdkit processes 1,024 values at a time, so the long arrays reach its second pass.
        fc.oneof(
          fc.array(anyValue, { maxLength: 300 }),
          fc.array(anyValue, { minLength: 1100, maxLength: 1300 }),
        ),
        fc.integer({ min: 0, max: 6 }),
        (values, decimals) => {
          const expected = Float64Array.from(values, (value) => round(value, decimals));

          // `toEqual` compares the arrays with `Object.is`, so NaN equals NaN and -0 differs from 0.
          expect(roundAll(Float64Array.from(values), decimals)).toEqual(expected);
        },
      ),
    );
  });

  it("rounds in place when `out` is `values`", () => {
    const values = Float64Array.of(1.140_000_000_000_000_1, Number.NaN, -0.3);

    expect(roundAll(values, 2, values)).toBe(values);
    expect(Array.from(values)).toEqual([1.14, Number.NaN, -0.3]);
  });
});
