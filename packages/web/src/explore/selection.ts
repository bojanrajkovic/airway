import type { Group } from "@airway/contract/api/query";
import type { ChartPick } from "../charts/pick.ts";

/** Resolves to a bucket's start: a date for a night, week, or month step, and an instant otherwise. */
export type Bucket = Temporal.PlainDate | Temporal.Instant;

/**
 * Resolves to the group, and the bucket in it, whose rows the Rows panel lists. A click on a chart
 * sets both. A click on a table row sets the group and sets `bucket` to null. A null `bucket`
 * selects every bucket.
 */
export type Selection = { group: Group; bucket: Bucket | null };

/** Converts a chart pick's x value to a bucket. */
export const pickBucket = (x: ChartPick["x"]): Bucket =>
  typeof x === "number" ? Temporal.Instant.fromEpochMilliseconds(x) : Temporal.PlainDate.from(x);

/** Converts a bucket to a chart pick's x value. */
export const toBucketX = (bucket: Bucket): ChartPick["x"] =>
  bucket instanceof Temporal.Instant ? bucket.epochMilliseconds : bucket.toString();
