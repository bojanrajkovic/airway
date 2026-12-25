import { describe, expect, it } from "vitest";
import { simplifyCondition, type Condition } from "../../src/query/condition.ts";
import { Comparison } from "../../src/registry/define.ts";

const filter = (value: number): Condition => ({ column: "duration", op: Comparison.Equal, value });
const [a, b, c, d] = [filter(1), filter(2), filter(3), filter(4)];

describe("simplifyCondition", () => {
  it.each<{ rule: string; from: Condition; to: Condition }>([
    { rule: "keeps a filter", from: a, to: a },
    {
      rule: "keeps a group whose word differs from its parent's",
      from: { and: [a, { or: [b, c] }] },
      to: { and: [a, { or: [b, c] }] },
    },
    {
      rule: "merges a group into a parent with the same word and keeps the members in order",
      from: { and: [a, { and: [b, c] }, d] },
      to: { and: [a, b, c, d] },
    },
    {
      rule: "replaces a group that has one member with that member",
      from: { or: [{ and: [a] }] },
      to: a,
    },
    {
      rule: "drops a repeated group",
      from: { and: [{ or: [a, b] }, c, { or: [a, b] }] },
      to: { and: [{ or: [a, b] }, c] },
    },
    {
      rule: "merges a group that has one member after its repeats are dropped",
      from: { and: [a, { or: [{ and: [b, c] }, { and: [b, c] }] }] },
      to: { and: [a, b, c] },
    },
  ])("$rule", ({ from, to }) => {
    expect(simplifyCondition(from)).toEqual(to);
  });
});
