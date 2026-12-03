import { describe, expect, test } from "vitest";
import { resolveNights } from "../../src/query/nights.ts";

const ZONE = "America/New_York";

describe("resolveNights", () => {
  test("ends the last seven nights at last night and covers exactly seven", () => {
    const now = Temporal.Instant.from("2030-03-10T15:00:00Z");

    const { from, to } = resolveNights({ last: 7 }, now, ZONE);

    expect(to.toString()).toBe("2030-03-09");
    expect(from.toString()).toBe("2030-03-03");
    expect(from.until(to).days + 1).toBe(7);
  });

  test("takes last night from the home zone's date when UTC is already on the next day", () => {
    // 03:00 UTC on the 10th is 22:00 on the 9th in New York, so last night is the 8th.
    const now = Temporal.Instant.from("2030-03-10T03:00:00Z");

    expect(resolveNights({ last: 1 }, now, ZONE).to.toString()).toBe("2030-03-08");
  });

  test("returns a range with two dates as written", () => {
    const now = Temporal.Instant.from("2030-03-10T15:00:00Z");

    const { from, to } = resolveNights({ from: "2029-12-30", to: "2030-01-02" }, now, ZONE);

    expect([from.toString(), to.toString()]).toEqual(["2029-12-30", "2030-01-02"]);
  });
});
