import { SummaryStep } from "@airway/contract/api/summary";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { groupNights } from "../../src/trends/buckets.ts";

const date = (text: string): Temporal.PlainDate => Temporal.PlainDate.from(text);
const group = (from: string, to: string, step: SummaryStep): string[] =>
  groupNights({ from: date(from), to: date(to), step }).map(
    (bucket) =>
      `${bucket.start.toString()} ${bucket.from.toString()}..${bucket.to.toString()}${bucket.whole ? "" : " cut"}`,
  );

test("returns one whole bucket per night", () => {
  expect(group("2030-01-30", "2030-02-01", SummaryStep.Night)).toEqual([
    "2030-01-30 2030-01-30..2030-01-30",
    "2030-01-31 2030-01-31..2030-01-31",
    "2030-02-01 2030-02-01..2030-02-01",
  ]);
});

test("starts weeks on Monday and cuts the weeks at the range's edges", () => {
  // 2030-01-07 is a Monday.
  expect(group("2030-01-09", "2030-01-22", SummaryStep.Week)).toEqual([
    "2030-01-07 2030-01-09..2030-01-13 cut",
    "2030-01-14 2030-01-14..2030-01-20",
    "2030-01-21 2030-01-21..2030-01-22 cut",
  ]);
});

test("starts months on the 1st and marks a month that the range covers exactly as whole", () => {
  expect(group("2030-02-01", "2030-03-10", SummaryStep.Month)).toEqual([
    "2030-02-01 2030-02-01..2030-02-28",
    "2030-03-01 2030-03-01..2030-03-10 cut",
  ]);
});

test("returns one cut bucket for a range inside one week", () => {
  expect(group("2030-01-08", "2030-01-09", SummaryStep.Week)).toEqual([
    "2030-01-07 2030-01-08..2030-01-09 cut",
  ]);
});

test("places every night of the range in exactly one bucket, in order", async () => {
  const day = fc.integer({ min: 0, max: 4000 });

  await fc.assert(
    fc.property(
      day,
      fc.integer({ min: 0, max: 800 }),
      fc.constantFrom(...Object.values(SummaryStep)),
      (offset, length, step) => {
        const from = date("2025-01-01").add({ days: offset });
        const to = from.add({ days: length });
        const buckets = groupNights({ from, to, step });

        expect(buckets[0]?.from.equals(from)).toBe(true);
        expect(buckets.at(-1)?.to.equals(to)).toBe(true);
        buckets.forEach((bucket, index) => {
          const next = buckets[index + 1];

          expect(Temporal.PlainDate.compare(bucket.start, bucket.from)).toBeLessThanOrEqual(0);
          expect(Temporal.PlainDate.compare(bucket.from, bucket.to)).toBeLessThanOrEqual(0);
          expect(next === undefined || next.from.equals(bucket.to.add({ days: 1 }))).toBe(true);
        });
      },
    ),
  );
});
