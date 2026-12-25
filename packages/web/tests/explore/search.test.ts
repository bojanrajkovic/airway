import { spec } from "@airway/contract/query/arbitrary";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { toExploreUrl } from "@airway/contract/query/link";
import { defaultParseSearch } from "@tanstack/react-router";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseSearch, readExploreQuery, stringifySearch } from "../../src/explore/search.ts";

const EVENTS = '{"v":2,"dataset":"events","nights":{"last":7}}';

describe("stringifySearch and parseSearch", () => {
  it("write the same search string as toExploreUrl and read back the same q", async () => {
    await fc.assert(
      fc.property(spec, (generated) => {
        const built = toExploreUrl(generated);
        // Skip a generated spec when its link would be longer than LINK_LIMIT.
        fc.pre(built.kind === "built");

        const q = toCanonicalJson(generated);
        const search = stringifySearch({ q });

        expect(built).toEqual({ kind: "built", url: `/explore${search}` });
        expect(parseSearch(search)).toEqual({ q });
      }),
    );
  });

  it("writes q first and the other params as the default writer does", () => {
    expect(stringifySearch({ events: "all", q: EVENTS })).toBe(
      `?q=${encodeURIComponent(EVENTS)}&events=all`,
    );
  });

  it("reads every param other than q as the default parser does", () => {
    const search = `?q=${encodeURIComponent(EVENTS)}&events=all&count=3`;

    expect(parseSearch(search)).toEqual({ ...defaultParseSearch(search), q: EVENTS });
    expect(parseSearch("?events=all")).toEqual({ events: "all" });
  });

  it("keeps text that isn't JSON as written", () => {
    expect(parseSearch(`?q=${encodeURIComponent('{"v":2,')}`)).toEqual({ q: '{"v":2,' });
  });
});

describe("readExploreQuery", () => {
  it("returns a new query when there's no q", () => {
    expect(readExploreQuery(undefined)).toEqual({ kind: "new" });
  });

  it("returns the spec in q", () => {
    const read = readExploreQuery(EVENTS);

    expect(read.kind).toBe("spec");
    expect(read.kind === "spec" && toCanonicalJson(read.spec)).toBe(EVENTS);
  });

  it("returns the raw text and the issues of a q it can't read", () => {
    const q = EVENTS.replace('"v":2', '"v":3');

    const read = readExploreQuery(q);

    expect(read.kind).toBe("unreadable");
    expect(read.kind === "unreadable" && read.raw).toBe(q);
    expect(read.kind === "unreadable" && read.issues.map(({ path }) => path)).toEqual(["v"]);
  });
});
