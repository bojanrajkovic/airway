// Edits the filters in a draft's condition.
import {
  buildGroup,
  listFilters,
  readGroup,
  type Condition,
  type Group,
  type GroupWord,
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

/** Applies `change` to the group at `path`, and returns the outer group with the result in it. */
function editGroup(
  group: Group,
  [index, ...rest]: ConditionPath,
  change: (group: Group) => Group,
): Condition {
  if (index === undefined) {
    return buildGroup(change(group));
  }

  return buildGroup({
    word: group.word,
    members: group.members.map((member, at) =>
      at === index ? editGroup(toOuterGroup(member), rest, change) : member,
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
  const where = editGroup(toOuterGroup(spec.where), path.slice(0, -1), ({ word, members }) => ({
    word,
    members: members.toSpliced(path.at(-1) ?? 0, 1, ...added),
  }));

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

/**
 * Resolves to a word between two filters. It joins the members at `index` and `index + 1` of the
 * group at `group`.
 */
export type Join = { word: GroupWord; group: ConditionPath; index: number };

/**
 * Resolves to one filter as the Filters row shows it.
 *
 * - `join` is the word before the filter, or null for the first filter.
 * - `opens` is the number of brackets that open before the filter.
 * - `closes` lists the path of each group whose bracket closes after the filter, innermost first.
 */
export type FilterPlace = {
  filter: Filter;
  path: ConditionPath;
  join: Join | null;
  opens: number;
  closes: ConditionPath[];
};

/**
 * Lists a group's filters. `outside` has the word and opening brackets before the first filter, and
 * the closing brackets after the last filter.
 */
function layOutGroup(
  { word, members }: Group,
  path: ConditionPath,
  outside: Pick<FilterPlace, "join" | "opens" | "closes">,
): FilterPlace[] {
  return members.flatMap((member, index) => {
    const own = [...path, index];
    const join = index === 0 ? outside.join : { word, group: path, index: index - 1 };
    const opens = index === 0 ? outside.opens : 0;
    const closes = index === members.length - 1 ? outside.closes : [];

    return "column" in member
      ? [{ filter: member, path: own, join, opens, closes }]
      : layOutGroup(toOuterGroup(member), own, {
          join,
          opens: opens + 1,
          closes: [own, ...closes],
        });
  });
}

/** Lists a condition's filters in reading order, with the words and brackets around each one. */
export function layOutFilters(where: Condition | undefined): FilterPlace[] {
  return layOutGroup(toOuterGroup(where), [], { join: null, opens: 0, closes: [] });
}

/**
 * Returns `spec` with one word between two filters changed from `and` to `or`, or from `or` to
 * `and`. In a group of two, the group's word changes. In a larger group, the two members beside the
 * word become a group with the other word.
 *
 * The result keeps any brackets that don't change which rows match, because they determine what the
 * next flip changes. With them, flipping the same word again returns a condition that matches the
 * original rows. Returns the contract's issues when
 * the groups would nest too deep.
 */
export function flipWord(spec: QuerySpec, { group, index }: Join): SpecParsed | SpecRejected {
  const where = editGroup(toOuterGroup(spec.where), group, ({ word, members }) => {
    const other = word === "and" ? "or" : "and";

    return members.length === 2
      ? { word: other, members }
      : {
          word,
          members: members.toSpliced(
            index,
            2,
            buildGroup({ word: other, members: members.slice(index, index + 2) }),
          ),
        };
  });

  return parseSpec({ ...spec, where });
}

/** Resolves to a query after a move, and the filter's path and position in it. */
type MovedFilter = { spec: QuerySpec; path: ConditionPath; position: number };

/**
 * Moves the filter at `path` one step earlier (-1) or later (1). The filter steps past a filter
 * beside it, into a group beside it, or out of its own group. A group left with one member becomes
 * that member.
 *
 * Returns undefined when the filter is already first (for -1) or last (for 1) in the query. Also
 * returns undefined when the filter and the group beside it are the only members of their group. Moving
 * the filter into that group would remove the group's brackets, and the opposite move couldn't
 * restore them.
 */
export function moveFilter(
  spec: QuerySpec,
  path: ConditionPath,
  step: -1 | 1,
): MovedFilter | undefined {
  const filter = findMember(spec.where, path);
  const parent = path.slice(0, -1);
  const from = path.at(-1);

  if (filter === undefined || from === undefined) {
    return undefined;
  }

  const outer = toOuterGroup(spec.where);
  const beside = findMember(spec.where, [...parent, from + step]);
  const place = <Item>(moved: Item, other: Item): Item[] =>
    step === -1 ? [moved, other] : [other, moved];
  let where: Condition;

  if (beside !== undefined) {
    const inner = readGroup(beside);

    if (inner !== undefined && toOuterGroup(findMember(spec.where, parent)).members.length === 2) {
      return undefined;
    }

    // Moving earlier puts the filter last in the group before it. Moving later puts it first in the
    // group after it.
    const replacement =
      inner === undefined
        ? place(filter, beside)
        : [
            buildGroup({
              word: inner.word,
              members: step === -1 ? [...inner.members, filter] : [filter, ...inner.members],
            }),
          ];

    where = editGroup(outer, parent, ({ word, members }) => ({
      word,
      members: members.toSpliced(Math.min(from, from + step), 2, ...replacement),
    }));
  } else {
    const at = parent.at(-1);

    if (at === undefined) {
      return undefined;
    }

    where = editGroup(outer, parent.slice(0, -1), ({ word, members }) => {
      const own = toOuterGroup(members[at]);
      const rest = buildGroup({ word: own.word, members: own.members.toSpliced(from, 1) });

      return { word, members: members.toSpliced(at, 1, ...place(filter, rest)) };
    });
  }

  const tidied = keepFilters(where, () => true);
  const places = layOutFilters(tidied);
  const position = places.findIndex((one) => one.filter === filter);

  return { spec: { ...spec, where: tidied }, path: places[position]?.path ?? path, position };
}
