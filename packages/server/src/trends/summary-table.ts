import { SAMPLE_METRICS, type RangeSummary } from "@airway/contract/api/summary";
import { getDisplayUnit } from "@airway/contract/registry/units";
import type { AgentTable } from "../query/agent-table.ts";
import { storedUnitOf } from "./summary-service.ts";

const COUNTS = ["start", "nights", "used_nights", "summarized_nights"];

/**
 * Flattens a summary into one table with a row per bucket: the bucket's start, its three night
 * counts, and then each of `metrics`. A metric is a nights metric or one of `SAMPLE_METRICS`, and
 * its column name ends with its display unit, such as `leak_p95 (L/min)`.
 */
export function toSummaryTable({ buckets }: RangeSummary, metrics: readonly string[]): AgentTable {
  const columns = metrics.map((name) => {
    const sample = SAMPLE_METRICS.find((metric) => metric.name === name);
    const stored =
      sample === undefined ? storedUnitOf("nights", name) : storedUnitOf("samples", sample.signal);

    const unit = stored === undefined ? "" : getDisplayUnit(stored).unit;

    // A per-hour index has no unit in the EDF header.
    return { name, sample, label: unit === "" ? name : `${name} (${unit})` };
  });

  return {
    columns: [...COUNTS, ...columns.map(({ label }) => label)],
    rows: buckets.map((bucket) => [
      bucket.start,
      bucket.nights,
      bucket.usedNights,
      bucket.summarizedNights,
      ...columns.map(({ name, sample }) =>
        sample === undefined
          ? (bucket.values[name] ?? null)
          : (bucket.samplePercentiles?.[sample.signal][sample.percentile] ?? null),
      ),
    ]),
  };
}
