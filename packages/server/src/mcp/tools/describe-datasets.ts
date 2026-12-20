import { DATASETS } from "@airway/contract/registry/datasets";
import { operationsFor, type Column, type Dataset } from "@airway/contract/registry/define";
import { displayUnit } from "@airway/contract/registry/units";
import { z } from "zod";
import type { Imported } from "../../query/imported-nights-service.ts";
import { storedUnit } from "@airway/edf/columns";
import { defineTool, INTERNAL_ERROR } from "../tool.ts";

function describeColumn(dataset: Dataset, column: Column): Record<string, unknown> {
  const stored = storedUnit(dataset.name, column);

  return {
    name: column.name,
    kind: column.kind,
    role: column.role,
    ...(stored === undefined
      ? {}
      : { stored_unit: stored.unit, display_unit: displayUnit(stored).unit }),
    ...(column.kind === "enum" ? { values: column.values } : {}),
    description: column.description,
  };
}

// Takes one sample column of each kind, so each kind's filter operations are listed once.
const KINDS = Object.fromEntries(
  DATASETS.flatMap(({ columns }) => columns).map((column) => [column.kind, operationsFor(column)]),
);

/** Returns the registry and the imported nights and version as the text of `describe_datasets`. */
export function describeDatasets({ nights, derivedVersion }: Imported): string {
  return JSON.stringify({
    derived_version: derivedVersion,
    nights: nights === null ? null : { from: nights.from.toString(), to: nights.to.toString() },
    filter_operations: KINDS,
    datasets: DATASETS.map((dataset) => ({
      name: dataset.name,
      description: dataset.description,
      grain: dataset.grain,
      columns: dataset.columns.map((column) => describeColumn(dataset, column)),
    })),
  });
}

export const describeDatasetsTool = defineTool(
  {
    name: "describe_datasets",
    title: "Describe datasets",
    description: [
      "Call this first. It lists every dataset and its columns.",
      "Each column has a kind, a role, its stored and display units, its allowed values, and a description.",
      "A column with the role `dimension` or the kind `date` can group rows.",
      "A column with the role `metric` can be calculated.",
      "`filter_operations` lists the filter operations for each kind of column.",
      "`grain` is the smallest `granularity` that run_query accepts for the dataset.",
      "`nights` is the first and last night that has data, and is null before the first import.",
      "Each dataset is a table of the same name in the `derived` schema.",
    ].join(" "),
    access: "read",
    input: z.strictObject({}),
  },
  (_args, { services, author, signal }) =>
    services.imported[author.channel]
      .read(signal)
      .map(describeDatasets)
      .mapErr(() => INTERNAL_ERROR),
);
