import { describe, expect, it } from "vitest";
import { DATASETS } from "../../src/registry/datasets.ts";
import type { Column } from "../../src/registry/define.ts";
import { nights } from "../../src/registry/nights.ts";
import { samples } from "../../src/registry/samples.ts";
import {
  PLD_SAMPLE_COLUMNS,
  storedUnit,
  STR_NIGHT_COLUMNS,
  STR_SETTINGS,
} from "../../src/registry/signals.ts";

const column = (dataset: string, name: string): Column | undefined =>
  DATASETS.find((one) => one.name === dataset)?.columns.find((one) => one.name === name);

describe("storedUnit", () => {
  it("finds a unit for every metric in the registry", () => {
    const missing = DATASETS.flatMap(({ name, columns }) =>
      columns
        .filter((one) => one.role === "metric" && storedUnit(name, one) === undefined)
        .map((one) => `${name}.${one.name}`),
    );

    expect(missing).toEqual([]);
  });

  it.for<[string, string, ReturnType<typeof storedUnit>]>([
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

const metricsOf = (columns: readonly { name: string; role: string }[]): Set<string> =>
  new Set(columns.filter((column) => column.role === "metric").map((column) => column.name));

describe("PLD_SAMPLE_COLUMNS", () => {
  it("fills every samples metric and no other column", () => {
    expect(new Set(PLD_SAMPLE_COLUMNS.map(([, column]) => column))).toEqual(
      metricsOf(samples.columns),
    );
  });
});

describe("STR_NIGHT_COLUMNS", () => {
  it.each(STR_NIGHT_COLUMNS)("%s fills a nights metric named %s", (_label, column) => {
    expect(metricsOf(nights.columns)).toContain(column);
  });
});

describe("STR_SETTINGS", () => {
  it("names a setting by its label unless the setting has its own name", () => {
    const names = new Map<string, string>(STR_SETTINGS);

    expect(names.get("S.AS.MinPress")).toBe("min_pressure");
    expect(names.get("S.Mask")).toBe("S.Mask");
    expect(names.size).toBe(22);
  });
});
