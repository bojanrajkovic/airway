import type { Filter } from "./spec.ts";

/** Resolves to a word that joins the members of a group. */
export type GroupWord = "and" | "or";

/**
 * Resolves to the part of a query that selects rows. It's one filter, or a group whose members are
 * joined with `and` or `or`. A member can itself be a group.
 */
export type Condition = Filter | { and: Condition[] } | { or: Condition[] };

/** Resolves to a group's word and members. */
export type Group = { word: GroupWord; members: Condition[] };

/** Returns the word and members of a group, or undefined for a filter. */
export function readGroup(condition: Condition): Group | undefined {
  if ("and" in condition) {
    return { word: "and", members: condition.and };
  }

  return "or" in condition ? { word: "or", members: condition.or } : undefined;
}

/** Builds the group that joins `members` with `word`. */
export function buildGroup({ word, members }: Group): Condition {
  return word === "and" ? { and: members } : { or: members };
}

/** Returns a condition's filters in the order they're written. */
export function listFilters(where: Condition | undefined): Filter[] {
  if (where === undefined) {
    return [];
  }

  if ("and" in where) {
    return where.and.flatMap(listFilters);
  }

  return "or" in where ? where.or.flatMap(listFilters) : [where];
}

/** Applies `map` to every filter in a condition and returns the new condition. */
export function mapFilters(where: Condition, map: (filter: Filter) => Filter): Condition {
  if ("and" in where) {
    return { and: where.and.map((member) => mapFilters(member, map)) };
  }

  return "or" in where ? { or: where.or.map((member) => mapFilters(member, map)) } : map(where);
}

/**
 * Drops each item that's the same as an earlier one. Repeating a filter or a
 * having doesn't change which rows match.
 */
export const removeDuplicates = <Item>(items: readonly Item[]): Item[] => [
  ...new Map(items.map((item) => [JSON.stringify(item), item])).values(),
];

/**
 * Removes the brackets that don't change which rows match, and each member that repeats an earlier
 * one. For example, `A and (B and C)` becomes `A and B and C`. A group with one member is
 * replaced by that member.
 */
export function simplifyCondition(condition: Condition): Condition {
  const group = readGroup(condition);

  if (group === undefined) {
    return condition;
  }

  const { word } = group;
  const members = group.members.map(simplifyCondition).flatMap((member) => {
    const inner = readGroup(member);

    return inner?.word === word ? inner.members : [member];
  });
  const kept = removeDuplicates(members);
  const [only] = kept;

  return kept.length === 1 && only !== undefined ? only : buildGroup({ word, members: kept });
}
