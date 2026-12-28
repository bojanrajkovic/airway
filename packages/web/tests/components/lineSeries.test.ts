import { describe, expect, it } from "vitest";
import { findLonePoints, buildYAxis } from "../../src/components/lineSeries.ts";

describe("findLonePoints", () => {
  it("marks a value whose neighbors are null or missing", () => {
    expect(findLonePoints([4, null, 2, 3, null, 0])).toEqual([
      true,
      false,
      false,
      false,
      false,
      true,
    ]);
  });
});

describe("buildYAxis", () => {
  it.each([
    [77, 80],
    [29.2, 40],
    [100, 100],
    [101, 200],
    [0.53, 0.6],
    [3, 4],
    [950, 1000],
  ])("for a largest value of %d, ends the axis at %d and labels the middle", (largest, max) => {
    expect(buildYAxis([{ data: [1 / 1000, null, largest] }])).toEqual({
      type: "value",
      min: 0,
      max,
      interval: max / 2,
    });
  });

  it("reads the values of a time axis's pairs, across every line", () => {
    expect(
      buildYAxis([
        { data: [[0, 3]] },
        {
          data: [
            [0, 55],
            [1, null],
          ],
        },
      ]),
    ).toMatchObject({ max: 60 });
  });

  it("covers 0 to 1 when no line has a value above 0", () => {
    expect(buildYAxis([{ data: [null, 0] }])).toMatchObject({ min: 0, max: 1, interval: 0.5 });
    expect(buildYAxis([])).toMatchObject({ min: 0, max: 1 });
  });

  it("lets ECharts fit the axis when a value is below 0", () => {
    expect(buildYAxis([{ data: [-2, 5] }])).toEqual({ type: "value", splitNumber: 2 });
  });
});
