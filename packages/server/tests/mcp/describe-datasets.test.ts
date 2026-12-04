import { AGENT_CHARACTER_LIMIT } from "@airway/contract/api/agent";
import { DATASETS } from "@airway/contract/registry/datasets";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { describeDatasets } from "../../src/mcp/tools/describe-datasets.ts";

const Described = z.object({
  derived_version: z.number().nullable(),
  nights: z.object({ from: z.string(), to: z.string() }).nullable(),
  filter_operations: z.record(z.string(), z.array(z.string())),
  datasets: z.array(
    z.object({
      name: z.string(),
      columns: z.array(
        z.object({
          name: z.string(),
          role: z.string(),
          kind: z.string(),
          stored_unit: z.string().optional(),
          display_unit: z.string().optional(),
        }),
      ),
    }),
  ),
});
const NOTHING = { deviceModel: null, nights: null, derivedVersion: null };

describe("describeDatasets", () => {
  it("lists every registry column, with both units for each metric", () => {
    const { datasets, filter_operations: operations } = Described.parse(
      JSON.parse(describeDatasets(NOTHING)),
    );
    const metrics = datasets.flatMap(({ columns }) =>
      columns.filter(({ role }) => role === "metric"),
    );

    expect(
      datasets.map(({ name, columns }) => [name, columns.map((column) => column.name)]),
    ).toEqual(DATASETS.map(({ name, columns }) => [name, columns.map((column) => column.name)]));
    expect(metrics.filter((metric) => metric.stored_unit === undefined)).toEqual([]);
    expect(metrics.filter((metric) => metric.display_unit === undefined)).toEqual([]);
    expect(new Set(Object.keys(operations))).toEqual(
      new Set(datasets.flatMap(({ columns }) => columns.map(({ kind }) => kind))),
    );
  });

  it("stores flow in L/s and displays it in L/min", () => {
    const { datasets } = Described.parse(JSON.parse(describeDatasets(NOTHING)));
    const flow = datasets
      .flatMap(({ columns }) => columns)
      .find(({ stored_unit: unit }) => unit === "L/s");

    expect(flow?.display_unit).toBe("L/min");
  });

  it("reports the imported nights and version, and fits in one agent result", () => {
    const text = describeDatasets({
      deviceModel: "AirSense 11",
      nights: {
        from: Temporal.PlainDate.from("2030-01-01"),
        to: Temporal.PlainDate.from("2030-01-31"),
      },
      derivedVersion: 1,
    });

    expect(Described.parse(JSON.parse(text))).toMatchObject({
      derived_version: 1,
      nights: { from: "2030-01-01", to: "2030-01-31" },
    });
    expect(text.length).toBeLessThan(AGENT_CHARACTER_LIMIT);
  });
});
