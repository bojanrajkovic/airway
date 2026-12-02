import { DATASETS } from "@airway/contract/registry/datasets";
import type { Column } from "@airway/contract/registry/define";
import { describe, expect, test } from "vitest";
import { storedUnit } from "../../src/query/units.ts";

const column = (dataset: string, name: string): Column | undefined =>
  DATASETS.find((one) => one.name === dataset)?.columns.find((one) => one.name === name);

describe("storedUnit", () => {
  test("finds a unit for every metric in the registry", () => {
    const missing = DATASETS.flatMap(({ name, columns }) =>
      columns
        .filter((one) => one.role === "metric" && storedUnit(name, one) === undefined)
        .map((one) => `${name}.${one.name}`),
    );

    expect(missing).toEqual([]);
  });

  test.for<[string, string, ReturnType<typeof storedUnit>]>([
    ["samples", "leak", { unit: "L/s", decimals: 2 }],
    ["sessions", "duration", { unit: "min", decimals: 1 }],
    ["events", "type", undefined],
    ["events", "ts", undefined],
  ])("returns the unit of %s.%s", ([dataset, name, unit]) => {
    const found = column(dataset, name);

    expect(found).toBeDefined();
    expect(found === undefined ? undefined : storedUnit(dataset, found)).toEqual(unit);
  });
});
