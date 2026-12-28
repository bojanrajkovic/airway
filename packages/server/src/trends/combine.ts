// Combines the nights of a week or month into one value per metric. docs/trends.md (How nights
// combine) lists the methods.
import type { MetricValues } from "@airway/contract/api/summary";
import { Combine } from "@airway/contract/registry/define";
import { nights } from "@airway/contract/registry/nights";

/** Lists the metric columns of the `nights` table. A summary reports these columns. */
export const NIGHTS_METRICS = nights.columns.filter((column) => column.role === "metric");

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

function computeMedian(values: readonly number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  const lower = sorted[Math.ceil(sorted.length / 2) - 1];

  return upper === undefined || lower === undefined ? null : (lower + upper) / 2;
}

// Averages an index's nightly values, weighting each night by the usage in the `weight` column. The
// result equals total events divided by total hours.
function computeRate(rows: readonly MetricValues[], name: string, weight: string): number | null {
  const weighted = rows.flatMap((row) => {
    const value = row[name] ?? null;
    const usage = row[weight] ?? null;

    return value === null || usage === null ? [] : [{ value, usage }];
  });
  const usage = sum(weighted.map((night) => night.usage));

  return usage === 0 ? null : sum(weighted.map((night) => night.value * night.usage)) / usage;
}

/**
 * Replaces a night's missing adjusted AHI and adjusted usage with the machine's AHI and usage. The
 * two AHIs of a week or month then cover the same nights and differ only by what airway removed.
 */
export const fillAdjusted = (values: MetricValues): MetricValues =>
  (values["adjusted_ahi"] ?? null) === null
    ? {
        ...values,
        adjusted_ahi: values["ahi"] ?? null,
        adjusted_usage: values["usage"] ?? null,
      }
    : values;

/**
 * Combines `rows`, one per night, into one value for each nights metric, using the metric's
 * `combine` method. Values stay in stored units. Each metric skips nights whose value is null, and
 * it's null when no night has a value.
 */
export function combine(rows: readonly MetricValues[]): MetricValues {
  return Object.fromEntries(
    NIGHTS_METRICS.map((metric): [string, number | null] => {
      const { name } = metric;
      const values = rows.flatMap((row) => row[name] ?? []);

      switch (metric.combine) {
        case Combine.Rate: {
          return [name, computeRate(rows, name, metric.weight)];
        }

        case Combine.Median: {
          return [name, computeMedian(values)];
        }

        case Combine.Max: {
          return [name, values.length === 0 ? null : Math.max(...values)];
        }

        case Combine.Mean: {
          return [name, values.length === 0 ? null : sum(values) / values.length];
        }
      }
    }),
  );
}
