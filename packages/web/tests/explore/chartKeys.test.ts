import type { Group } from "@airway/contract/api/query";
import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { getAxisBuckets, getChartKeyAction } from "../../src/explore/chartKeys.ts";
import { toBucketX, type Selection } from "../../src/explore/selection.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const group = (rank: number): Group => ({ rank, breakdowns: [rank], totals: [] });

const GROUPS = [group(1), group(2), group(3)];
const BUCKETS = [date("2030-01-01"), date("2030-01-02"), date("2030-01-03")];
const at = (rank: number, bucket: number): Selection => ({
  group: group(rank),
  bucket: BUCKETS[bucket] ?? null,
});

/** Returns the action's kind and the group rank and bucket index of its selection, or `ignore`. */
function press(key: string, current: Selection | null): [string, number, number] | "ignore" {
  const action = getChartKeyAction(key, current, GROUPS, BUCKETS);

  if (action.kind === "ignore") {
    return "ignore";
  }

  const { group: selected, bucket } = action.selection;
  const index = BUCKETS.findIndex(
    (one) => bucket instanceof Temporal.PlainDate && one.equals(bucket),
  );

  return [action.kind, selected.rank, index];
}

describe("getChartKeyAction", () => {
  it.each([
    { key: "ArrowRight", from: [2, 1], to: ["move", 2, 2] },
    { key: "ArrowLeft", from: [2, 1], to: ["move", 2, 0] },
    { key: "ArrowUp", from: [2, 1], to: ["move", 1, 1] },
    { key: "ArrowDown", from: [2, 1], to: ["move", 3, 1] },
    { key: "Enter", from: [2, 1], to: ["select", 2, 1] },
  ])("$key from group $from.0, bucket $from.1 returns $to", ({ key, from, to }) => {
    expect(press(key, at(from[0] ?? 0, from[1] ?? 0))).toEqual(to);
  });

  it.each([
    { key: "ArrowRight", from: [1, 2], to: ["move", 1, 2] },
    { key: "ArrowLeft", from: [1, 0], to: ["move", 1, 0] },
    { key: "ArrowUp", from: [1, 0], to: ["move", 1, 0] },
    { key: "ArrowDown", from: [3, 0], to: ["move", 3, 0] },
  ])("$key stops at the edge: group $from.0, bucket $from.1", ({ key, from, to }) => {
    expect(press(key, at(from[0] ?? 0, from[1] ?? 0))).toEqual(to);
  });

  it("moves to the first bucket of the first group when nothing is selected", () => {
    expect(press("ArrowRight", null)).toEqual(["move", 1, 0]);
  });

  it("starts at the first bucket of a group that a table row selected", () => {
    expect(press("ArrowDown", { group: group(3), bucket: null })).toEqual(["move", 3, 0]);
  });

  it("moves from the selected bucket in the first group when the selected group isn't charted", () => {
    expect(press("ArrowLeft", { group: group(12), bucket: BUCKETS[2] ?? null })).toEqual([
      "move",
      1,
      1,
    ]);
  });

  it("ignores other keys, and arrow keys on a chart without buckets", () => {
    expect(press("Tab", at(1, 1))).toBe("ignore");
    expect(getChartKeyAction("ArrowRight", null, GROUPS, [])).toEqual({ kind: "ignore" });
  });
});

describe("getAxisBuckets", () => {
  it("returns each bucket of a night axis", () => {
    const x = { kind: "night", step: SummaryStep.Night, buckets: BUCKETS } as const;

    expect(getAxisBuckets(x, [])).toBe(BUCKETS);
  });

  it("returns the times on an instant axis where a line has a value, sorted by time", () => {
    const x = {
      kind: "instant",
      from: Temporal.Instant.fromEpochMilliseconds(0),
      to: Temporal.Instant.fromEpochMilliseconds(10_000),
    } as const;
    const lines = [
      {
        data: [
          [3000, 2],
          [4000, null],
        ] satisfies [number, number | null][],
      },
      {
        data: [
          [1000, 5],
          [3000, 1],
        ] satisfies [number, number | null][],
      },
    ];

    expect(getAxisBuckets(x, lines).map(toBucketX)).toEqual([1000, 3000]);
  });
});
