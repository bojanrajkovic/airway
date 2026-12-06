import { describe, expect, test } from "vitest";
import { toDisplayRows } from "../../src/query/units.ts";

describe("toDisplayRows", () => {
  test("converts a number in a column with a stored unit, and passes every other cell through", () => {
    const at = Temporal.Instant.from("2026-01-15T08:00:00Z");
    const columns = [
      { stored: { unit: "L/s", decimals: 2 } },
      { stored: { unit: "cmH2O", decimals: 1 } },
      {},
      { stored: { unit: "L", decimals: 2 } },
      {},
    ];

    expect(
      toDisplayRows(
        [
          [0.4, 9.6, 12, 0.5, at],
          [null, null, 0, null, null],
        ],
        columns,
      ),
    ).toEqual([
      [24, 9.6, 12, 500, at],
      [null, null, 0, null, null],
    ]);
  });
});
