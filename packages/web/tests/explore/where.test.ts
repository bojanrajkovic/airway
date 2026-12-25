import { listFilters } from "@airway/contract/query/condition";
import type { QuerySpec, SpecParsed, SpecRejected } from "@airway/contract/query/spec";
import { Comparison } from "@airway/contract/registry/define";
import { describe, expect, it } from "vitest";
import { removeMember, setFilter, type FilterFields } from "../../src/explore/where.ts";
import { querySpec } from "../support/results.ts";

const draft = (where?: unknown): QuerySpec =>
  querySpec({ v: 2, dataset: "events", nights: { last: 30 }, where });
const session = (value: number): FilterFields => ({
  column: "session",
  op: Comparison.Equal,
  value,
});
const [a, b, c, d] = [session(1), session(2), session(3), session(4)];

/** Returns the condition of an accepted edit, or fails the test. */
function whereOf(edited: SpecParsed | SpecRejected): QuerySpec["where"] {
  if (edited.kind === "rejected") {
    throw new Error(edited.issues.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  }

  return edited.spec.where;
}

describe("setFilter", () => {
  it.each([
    { edit: "adds a first filter", where: undefined, path: [0], next: { and: [a] } },
    { edit: "joins a second filter with `and`", where: b, path: [1], next: { and: [b, a] } },
    { edit: "replaces the only filter", where: b, path: [0], next: { and: [a] } },
    {
      edit: "keeps `or` when it adds a third filter",
      where: { or: [b, c] },
      path: [2],
      next: { or: [b, c, a] },
    },
    {
      edit: "replaces a filter inside a nested group",
      where: { and: [b, { or: [c, d] }] },
      path: [1, 0],
      next: { and: [b, { or: [a, d] }] },
    },
    {
      edit: "adds a filter at the end of a nested group",
      where: { and: [b, { or: [c, { and: [c, d] }] }, d] },
      path: [1, 1, 2],
      next: { and: [b, { or: [c, { and: [c, d, a] }] }, d] },
    },
  ])("$edit", ({ where, path, next }) => {
    expect(whereOf(setFilter(draft(where), path, a))).toStrictEqual(next);
  });

  it("returns the contract's issues for a value that the column doesn't take", () => {
    expect(setFilter(draft(), [0], { ...a, value: "one" })).toMatchObject({ kind: "rejected" });
  });

  it("rejects a filter that makes the total across all groups exceed the limit", () => {
    const full = draft({ and: [a, { or: Array.from({ length: 19 }, () => b) }] });

    expect(listFilters(full.where)).toHaveLength(20);
    expect(setFilter(full, [2], c)).toMatchObject({ kind: "rejected" });
  });
});

describe("removeMember", () => {
  it.each([
    { edit: "removes the only filter", where: a, path: [0], next: undefined },
    {
      edit: "removes only the filter at the path when the group has an identical filter",
      where: { or: [a, b, { ...a }] },
      path: [2],
      next: { or: [a, b] },
    },
    {
      edit: "replaces a group with its remaining member when only one is left",
      where: { and: [a, { or: [b, c] }] },
      path: [1, 0],
      next: { and: [a, c] },
    },
    {
      edit: "returns the remaining group as the whole condition",
      where: { and: [a, { or: [b, c] }] },
      path: [0],
      next: { or: [b, c] },
    },
    {
      edit: "removes a whole group",
      where: { and: [a, { or: [b, c] }, d] },
      path: [1],
      next: { and: [a, d] },
    },
  ])("$edit", ({ where, path, next }) => {
    expect(removeMember(draft(where), path).where).toStrictEqual(next);
  });
});
