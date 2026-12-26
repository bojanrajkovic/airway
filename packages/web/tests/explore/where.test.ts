import { toCanonicalJson } from "@airway/contract/query/canonical";
import { listFilters } from "@airway/contract/query/condition";
import type { QuerySpec, SpecParsed, SpecRejected } from "@airway/contract/query/spec";
import { Comparison } from "@airway/contract/registry/define";
import { describe, expect, it } from "vitest";
import {
  flipWord,
  layOutFilters,
  moveFilter,
  removeMember,
  setFilter,
  type FilterFields,
} from "../../src/explore/where.ts";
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

describe("layOutFilters", () => {
  it("returns the filters in reading order with the words and brackets around them", () => {
    const { where } = draft({ and: [a, { or: [b, { and: [c, d] }] }] });

    expect(layOutFilters(where)).toStrictEqual([
      { filter: a, path: [0], join: null, opens: 0, closes: [] },
      { filter: b, path: [1, 0], join: { word: "and", group: [], index: 0 }, opens: 1, closes: [] },
      {
        filter: c,
        path: [1, 1, 0],
        join: { word: "or", group: [1], index: 0 },
        opens: 1,
        closes: [],
      },
      {
        filter: d,
        path: [1, 1, 1],
        join: { word: "and", group: [1, 1], index: 0 },
        opens: 0,
        closes: [[1, 1], [1]],
      },
    ]);
  });

  it("returns no filters for a query without a condition", () => {
    expect(layOutFilters(undefined)).toStrictEqual([]);
  });
});

describe("flipWord", () => {
  it.each([
    {
      edit: "changes the word of a group of two",
      where: { and: [a, b] },
      join: { word: "and", group: [], index: 0 },
      next: { or: [a, b] },
    },
    {
      edit: "groups the two filters beside a word in a group of three",
      where: { and: [a, b, c] },
      join: { word: "and", group: [], index: 1 },
      next: { and: [a, { or: [b, c] }] },
    },
    {
      edit: "groups two filters inside a nested group",
      where: { and: [a, { or: [b, c, d] }] },
      join: { word: "or", group: [1], index: 0 },
      next: { and: [a, { or: [{ and: [b, c] }, d] }] },
    },
  ] as const)("$edit", ({ where, join, next }) => {
    expect(whereOf(flipWord(draft(where), join))).toStrictEqual(next);
  });

  it("matches the original rows after two flips of the same word", () => {
    const start = draft({ and: [a, b, c] });
    const flipped = draft(whereOf(flipWord(start, { word: "and", group: [], index: 1 })));
    const back = draft(whereOf(flipWord(flipped, { word: "or", group: [1], index: 0 })));

    expect(back.where).toStrictEqual({ and: [a, { and: [b, c] }] });
    expect(toCanonicalJson(back)).toBe(toCanonicalJson(start));
  });

  it("rejects a flip that would nest a fourth level", () => {
    const deep = draft({ and: [a, { or: [b, { and: [a, c, d] }] }] });

    expect(flipWord(deep, { word: "and", group: [1, 1], index: 0 })).toMatchObject({
      kind: "rejected",
    });
  });
});

describe("moveFilter", () => {
  it.each([
    {
      edit: "swaps a filter with the filter after it",
      where: { and: [a, b] },
      path: [0],
      step: 1,
      next: { and: [b, a] },
      to: { path: [1], position: 1 },
    },
    {
      edit: "moves a filter later into a group, as its first member",
      where: { and: [a, d, { or: [b, c] }] },
      path: [1],
      step: 1,
      next: { and: [a, { or: [d, b, c] }] },
      to: { path: [1, 0], position: 1 },
    },
    {
      edit: "moves a filter earlier into a group, as its last member",
      where: { and: [{ or: [b, c] }, d, a] },
      path: [1],
      step: -1,
      next: { and: [{ or: [b, c, d] }, a] },
      to: { path: [0, 2], position: 2 },
    },
    {
      edit: "moves the first filter of a group out and places it before the group",
      where: { and: [a, { or: [b, c, d] }] },
      path: [1, 0],
      step: -1,
      next: { and: [a, b, { or: [c, d] }] },
      to: { path: [1], position: 1 },
    },
    {
      edit: "replaces a group with its remaining filter when the other one moves out",
      where: { and: [a, { or: [b, c] }] },
      path: [1, 1],
      step: 1,
      next: { and: [a, b, c] },
      to: { path: [2], position: 2 },
    },
  ] as const)("$edit", ({ where, path, step, next, to }) => {
    const moved = moveFilter(draft(where), path, step);

    expect(moved?.spec.where).toStrictEqual(next);
    expect(moved).toMatchObject(to);
  });

  it.each([
    { end: "first", path: [0], step: -1 },
    { end: "last", path: [1], step: 1 },
  ] as const)("returns undefined for the $end filter of the query", ({ path, step }) => {
    expect(moveFilter(draft({ and: [a, b] }), path, step)).toBeUndefined();
  });

  it.each([
    { group: "the outer group", where: { and: [a, { or: [b, c] }] }, path: [0], step: 1 },
    { group: "the outer group", where: { and: [{ or: [b, c] }, a] }, path: [1], step: -1 },
    {
      group: "a nested group",
      where: { and: [a, { or: [b, { and: [c, d] }] }] },
      path: [1, 0],
      step: 1,
    },
  ] as const)(
    "returns undefined for a move of $step when the filter and the group beside it are the only members of $group",
    ({ where, path, step }) => {
      expect(moveFilter(draft(where), path, step)).toBeUndefined();
    },
  );
});
