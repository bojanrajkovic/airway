import { SummaryStep } from "@airway/contract/api/summary";
import { parseExploreQuery } from "@airway/contract/query/link";
import { CalculationOp } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import { describe, expect, it } from "vitest";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { THERAPY_TILES, buildTileSpec } from "../../src/trends/tiles.ts";

const RANGE = {
  step: SummaryStep.Week,
  from: Temporal.PlainDate.from("2030-01-01"),
  to: Temporal.PlainDate.from("2030-03-31"),
};

describe("buildTileSpec", () => {
  it.each(THERAPY_TILES.map(({ title, metric }) => [title, metric.name]))(
    "averages the %s tile's metric in the nights dataset by night over the page's range",
    (_, column) => {
      const q = toCanonicalJson(buildTileSpec(column, RANGE));

      expect(parseExploreQuery(q)).toMatchObject({
        kind: "parsed",
        spec: {
          dataset: "nights",
          granularity: Granularity.Night,
          nights: { from: "2030-01-01", to: "2030-03-31" },
          calculations: [{ op: CalculationOp.Avg, column }],
        },
      });
    },
  );
});
