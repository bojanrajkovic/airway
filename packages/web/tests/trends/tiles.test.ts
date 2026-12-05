import { SummaryStep } from "@airway/contract/api/summary";
import { parseExploreQuery } from "@airway/contract/query/link";
import { CalculationOp } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import { describe, expect, it } from "vitest";
import { THERAPY_TILES, tileHref } from "../../src/trends/tiles.ts";

const RANGE = {
  step: SummaryStep.Week,
  from: Temporal.PlainDate.from("2030-01-01"),
  to: Temporal.PlainDate.from("2030-03-31"),
};

describe("tileHref", () => {
  it.each(THERAPY_TILES.map(({ title, metric }) => [title, metric.name]))(
    "opens the %s tile's metric in the nights dataset by night over the page's range",
    (_, column) => {
      const q = new URL(tileHref(column, RANGE), "http://airway.test").searchParams.get("q");

      expect(parseExploreQuery(q ?? "")._unsafeUnwrap()).toMatchObject({
        dataset: "nights",
        granularity: Granularity.Night,
        nights: { from: "2030-01-01", to: "2030-03-31" },
        calculations: [{ op: CalculationOp.Avg, column }],
      });
    },
  );
});
