import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { spec } from "../../src/query/arbitrary.ts";
import { canonicalize } from "../../src/query/canonical.ts";
import { parseExploreQuery, toExploreUrl } from "../../src/query/link.ts";
import { querySpec } from "../../src/query/spec.ts";

const events = { v: 2, dataset: "events", nights: { last: 7 } };
/** Returns a link's `q`, decoded the way a router decodes it. */
const queryOf = (url: string): string =>
  new URL(url, "http://airway.test").searchParams.get("q") ?? "";

describe("toExploreUrl", () => {
  it("puts the canonical JSON in q", () => {
    expect(toExploreUrl(querySpec.parse({ ...events, limit: 100 }))).toEqual({
      kind: "built",
      url: `/explore?q=${encodeURIComponent('{"v":2,"dataset":"events","nights":{"last":7}}')}`,
    });
  });

  it("returns too_long for a spec whose link is longer than LINK_LIMIT", () => {
    const and = Array.from({ length: 20 }, (_, filter) => ({
      column: "session",
      op: "in",
      value: Array.from({ length: 50 }, (__, index) => 1_000_000 + filter * 50 + index),
    }));
    const long = querySpec.parse({ ...events, where: { and } });

    expect(toExploreUrl(long)).toEqual({ kind: "too_long" });
  });
});

describe("parseExploreQuery", () => {
  it("reads back the query a link was made from", async () => {
    await fc.assert(
      fc.property(spec, (generated) => {
        const built = toExploreUrl(generated);
        // A generated spec can be too long for a link, so it has no link to read back.
        fc.pre(built.kind === "built");

        const read = parseExploreQuery(queryOf(built.url));

        expect(read.kind === "parsed" && canonicalize(read.spec)).toEqual(canonicalize(generated));
      }),
    );
  });

  it("reads a version 1 link", () => {
    expect(parseExploreQuery(JSON.stringify({ ...events, v: 1 }))).toEqual(
      parseExploreQuery(JSON.stringify(events)),
    );
  });

  it.for([
    { what: "text that isn't JSON", q: '{"v":2,', path: "", says: "JSON" },
    {
      what: "a version it doesn't know",
      q: JSON.stringify({ ...events, v: 3 }),
      path: "v",
      says: "expected 2",
    },
    {
      what: "a spec that breaks a rule",
      q: JSON.stringify({ ...events, breakdowns: ["duration"] }),
      path: "breakdowns[0]",
      says: "hour_of_night",
    },
  ])("keeps the raw text of $what, for the error view", ({ q, path, says }) => {
    const read = parseExploreQuery(q);
    const [issue] = read.kind === "unreadable" ? read.issues : [];

    expect(read).toMatchObject({ kind: "unreadable", raw: q });
    expect(issue?.path).toBe(path);
    expect(issue?.message).toContain(says);
  });
});
