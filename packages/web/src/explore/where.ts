// Edits the filters in a draft's condition.
import {
  buildGroup,
  listFilters,
  readGroup,
  type Condition,
  type Group,
} from "@airway/contract/query/condition";
import {
  parseSpec,
  type Filter,
  type QuerySpec,
  type SpecParsed,
  type SpecRejected,
} from "@airway/contract/query/spec";
import type { FilterOperation } from "@airway/contract/registry/define";

/**
 * Resolves to the indexes that locate a member in a condition, with one index per level. In
 * `A and (B or C)`, the path of C is `[1, 1]`. A query's only filter has the path `[0]`.
 */
export type ConditionPath = readonly number[];

/**
 * Returns the outermost group of a condition. For a single filter or an undefined condition, it
 * returns an `and` group, so the builder joins a second filter to the first with `and`.
 */
export function toOuterGroup(where: Condition | undefined): Group {
  if (where === undefined) {
    return { word: "and", members: [] };
  }

  return readGroup(where) ?? { word: "and", members: [where] };
}

/** Returns the filter or group at `path`, or undefined when `path` is outside the condition. */
export function findMember(
  where: Condition | undefined,
  path: ConditionPath,
): Condition | undefined {
  return path.reduce<Condition | undefined>(
    (parent, index) => toOuterGroup(parent).members[index],
    where,
  );
}

/** Applies `change` to the members of the group at `path`, and returns the outer group with them. */
function editMembers(
  { word, members }: Group,
  [index, ...rest]: ConditionPath,
  change: (members: Condition[]) => Condition[],
): Condition {
  if (index === undefined) {
    return buildGroup({ word, members: change(members) });
  }

  return buildGroup({
    word,
    members: members.map((member, at) =>
      at === index ? editMembers(toOuterGroup(member), rest, change) : member,
    ),
  });
}

/**
 * Resolves to a filter's fields before `parseSpec` checks them against the column. A null check
 * omits `value`, and a list operation takes a list.
 */
export type FilterFields = {
  column: string;
  op: FilterOperation;
  value?: string | number | boolean | (string | number | boolean)[];
};

/**
 * Returns `spec` with `next` as the filter at `path`, or the contract's issues when `parseSpec`
 * rejects the result. When the last index of `path` equals the number of members in the
 * group, `setFilter` adds `next` after the last member.
 */
export function setFilter(
  spec: QuerySpec,
  path: ConditionPath,
  next: FilterFields,
): SpecParsed | SpecRejected {
  const checked = parseSpec({ ...spec, where: next });

  if (checked.kind === "rejected") {
    return checked;
  }

  const added = checked.spec.where === undefined ? [] : [checked.spec.where];
  const where = editMembers(toOuterGroup(spec.where), path.slice(0, -1), (members) =>
    members.toSpliced(path.at(-1) ?? 0, 1, ...added),
  );

  return parseSpec({ ...spec, where });
}

/**
 * Returns a condition that contains only the filters for which `keep` returns true, or undefined
 * when there are none. When a group has one member left, that member replaces the group.
 */
export function keepFilters(
  where: Condition | undefined,
  keep: (filter: Filter) => boolean,
): Condition | undefined {
  if (where === undefined || "column" in where) {
    return where !== undefined && keep(where) ? where : undefined;
  }

  const { word, members } = toOuterGroup(where);
  const kept = members.flatMap((member) => keepFilters(member, keep) ?? []);

  return kept.length < 2 ? kept[0] : buildGroup({ word, members: kept });
}

/** Returns `spec` without the filter or group at `path`. */
export function removeMember(spec: QuerySpec, path: ConditionPath): QuerySpec {
  const removed = listFilters(findMember(spec.where, path));

  return {
    ...spec,
    where: keepFilters(spec.where, (filter) => !removed.includes(filter)),
  };
}
