import { describe, expect, it } from "vitest";
import { ShortLinkKind } from "../../src/notes/values.ts";
import { computeShortCode, type ShortLinkTarget } from "../../src/query/short-code.ts";
import { querySpec } from "../../src/query/spec.ts";

const spec = (input: unknown): ShortLinkTarget => ({
  kind: ShortLinkKind.Spec,
  spec: querySpec.parse(input),
});
const events = { v: 2, dataset: "events", nights: { last: 7 } };

describe("computeShortCode", () => {
  // If a code changes, airway creates a second short link for a query that already has one.
  it.for([
    { target: spec(events), code: "ewcvrbfxfn" },
    {
      target: spec({
        v: 2,
        dataset: "samples",
        nights: { from: "2031-03-01", to: "2031-03-31" },
        calculations: [{ op: "P95", column: "leak" }],
        breakdowns: ["hour_of_night"],
        granularity: "night",
      }),
      code: "kjxajhdyx9",
    },
    {
      target: spec({
        v: 2,
        dataset: "nights",
        nights: { last: 90 },
        calculations: [{ op: "AVG", column: "ahi" }],
        where: { column: "usage", op: ">", value: 240 },
        granularity: "week",
      }),
      code: "qjqst9zn6v",
    },
    {
      target: {
        kind: ShortLinkKind.Sql,
        text: "select count(*) from nights",
      } satisfies ShortLinkTarget,
      code: "twzsvpdnh7",
    },
  ])("still gives $code", async ({ target, code }) => {
    await expect(computeShortCode(target)).resolves.toBe(code);
  });

  it("gives one code to the same query written two ways", async () => {
    const reordered = { nights: { last: 7 }, limit: 100, dataset: "events", v: 2 };

    await expect(computeShortCode(spec(reordered))).resolves.toBe(
      await computeShortCode(spec(events)),
    );
  });

  it("gives different codes to a spec and to SQL with the same text", async () => {
    const text = '{"v":2,"dataset":"events","nights":{"last":7}}';

    await expect(computeShortCode({ kind: ShortLinkKind.Sql, text })).resolves.not.toBe(
      await computeShortCode(spec(events)),
    );
  });

  it("ignores white space around a SQL statement", async () => {
    await expect(
      computeShortCode({ kind: ShortLinkKind.Sql, text: "\n  select 1\n" }),
    ).resolves.toBe(await computeShortCode({ kind: ShortLinkKind.Sql, text: "select 1" }));
  });
});
