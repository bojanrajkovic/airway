import { describe, expect, it } from "vitest";
import { lonePoints } from "../../src/ui/lineSeries.ts";

describe("lonePoints", () => {
  it("marks a value whose neighbors are null or missing", () => {
    expect(lonePoints([4, null, 2, 3, null, 0])).toEqual([true, false, false, false, false, true]);
  });
});
