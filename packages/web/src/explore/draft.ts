import type { AppStatus } from "@airway/contract/api/status";
import { valuesOf } from "@airway/contract/enum";
import { DATASETS } from "@airway/contract/registry/datasets";
import {
  Granularity,
  type Column,
  type Dataset,
  type FilterOperation,
} from "@airway/contract/registry/define";
import {
  breakdownsFor,
  formatCalculationLabel,
  CalculationOp,
  columnsFor,
  DEFAULT_LIMIT,
  FilterCombination,
  granularitiesFor,
  granularityOf,
  parseSpec,
  type Calculation,
  type Filter,
  type Having,
  type Nights,
  type Order,
  type QuerySpec,
  type QuerySpecInput,
  type SpecParsed,
  type SpecRejected,
} from "@airway/contract/query/spec";

/** Returns the query that a page without `?q=` starts from, which counts nights over the last 30. */
export function createQuery(): QuerySpec {
  return {
    v: 1,
    dataset: "nights",
    nights: { last: 30 },
    calculations: [COUNT],
    filters: [],
    filter_combination: FilterCombination.And,
    breakdowns: [],
    orders: [],
    havings: [],
    limit: DEFAULT_LIMIT,
    granularity: "auto",
  };
}

const COUNT = { op: CalculationOp.Count } as const;

/**
 * Returns whether `parseSpec` accepts a spec that has the dataset and nights of `spec` and only
 * `clauses`. Only the contract encodes the registry's rules, so every edit asks `parseSpec`.
 */
function fits(
  { dataset, nights }: Pick<QuerySpec, "dataset" | "nights">,
  clauses: Partial<QuerySpecInput>,
): boolean {
  return parseSpec({ v: 1, dataset, nights, ...clauses }).kind === "parsed";
}

/**
 * Returns the orders and havings of `spec` that `parseSpec` accepts in a query with these
 * calculations and breakdowns. An order must name a calculation or a breakdown of the query, and a
 * having must name a calculation.
 */
function keepFitting(
  spec: QuerySpec,
  calculations: Calculation[],
  breakdowns: string[],
): Pick<QuerySpec, "orders" | "havings"> {
  return {
    orders: spec.orders.filter((one) => fits(spec, { calculations, breakdowns, orders: [one] })),
    havings: spec.havings.filter((one) => fits(spec, { calculations, havings: [one] })),
  };
}

/** Resolves to one clause that a dataset switch removed from a query. */
export type RemovedClause =
  | { kind: "calculation"; calculation: Calculation }
  | { kind: "filter"; filter: Filter }
  | { kind: "breakdown"; column: string }
  | { kind: "order"; order: Order }
  | { kind: "having"; having: Having };

/**
 * Resolves to what `switchDataset` returns: the new query, the clauses it removed, in the order the
 * query lists them, and the step it replaced with `auto`, or null when it kept the step.
 */
export type Switched = { spec: QuerySpec; removed: RemovedClause[]; resetStep: Granularity | null };

/**
 * Returns `spec` moved to the dataset named `dataset`. It keeps each calculation, filter,
 * breakdown, order, and having that `parseSpec` accepts on the new dataset, and removes the rest.
 * It also removes each order or having that names a removed calculation. When it removes every
 * calculation, it adds a COUNT. A step that the new dataset doesn't allow becomes `auto`.
 */
export function switchDataset(spec: QuerySpec, dataset: string): Switched {
  const moved = { ...spec, dataset };

  const calculations = spec.calculations.filter((one) => fits(moved, { calculations: [one] }));
  const kept = calculations.length > 0 ? calculations : [COUNT];
  const filters = spec.filters.filter((one) => fits(moved, { filters: [one] }));
  const breakdowns = spec.breakdowns.filter((one) => fits(moved, { breakdowns: [one] }));
  const { orders, havings } = keepFitting(moved, kept, breakdowns);
  const step = spec.granularity;
  const resetStep =
    step === undefined || step === "auto" || fits(moved, { granularity: step }) ? null : step;

  const removed: RemovedClause[] = [
    ...spec.calculations
      .filter((one) => !calculations.includes(one))
      .map((calculation) => ({ kind: "calculation", calculation }) as const),
    ...spec.filters
      .filter((one) => !filters.includes(one))
      .map((filter) => ({ kind: "filter", filter }) as const),
    ...spec.breakdowns
      .filter((one) => !breakdowns.includes(one))
      .map((column) => ({ kind: "breakdown", column }) as const),
    ...spec.orders
      .filter((one) => !orders.includes(one))
      .map((order) => ({ kind: "order", order }) as const),
    ...spec.havings
      .filter((one) => !havings.includes(one))
      .map((having) => ({ kind: "having", having }) as const),
  ];

  return {
    spec: {
      ...spec,
      dataset,
      calculations: kept,
      filters,
      breakdowns,
      orders,
      havings,
      ...(resetStep === null ? {} : { granularity: "auto" }),
    },
    removed,
    resetStep,
  };
}

/** Looks up the spec's dataset in the registry. */
export function datasetOf(spec: QuerySpec): Dataset {
  // A parsed spec's dataset is always in the registry, so the fallback never runs.
  return DATASETS.find(({ name }) => name === spec.dataset) ?? DATASETS[0];
}

/**
 * Returns `spec` with `next` as the calculation at `index`, or the contract's issues when
 * `parseSpec` rejects the result. An index of `spec.calculations.length` adds `next` after the
 * last calculation.
 *
 * Each order and having that named the replaced calculation names `next` in the result. The
 * function removes a having whose value `next` can't be compared with, such as a date once
 * MAX(night) becomes COUNT.
 */
export function setCalculation(
  spec: QuerySpec,
  index: number,
  next: Calculation,
): SpecParsed | SpecRejected {
  const old = spec.calculations[index];
  const label = old === undefined ? undefined : formatCalculationLabel(old);
  const calculations = spec.calculations.toSpliced(index, 1, next);
  const column = "column" in next ? { column: next.column } : {};

  const orders = spec.orders.map((one) =>
    one.op !== undefined && formatCalculationLabel({ op: one.op, column: one.column }) === label
      ? { op: next.op, ...column, order: one.order }
      : one,
  );
  const havings = spec.havings
    .map((one) =>
      formatCalculationLabel({ op: one.calculate_op, column: one.column }) === label
        ? { calculate_op: next.op, ...column, op: one.op, value: one.value }
        : one,
    )
    .filter((one) => fits(spec, { calculations, havings: [one] }));

  return parseSpec({ ...spec, calculations, orders, havings });
}

/**
 * Returns `spec` without the calculation at `index`, and without the orders and havings that name
 * it. When that calculation is the only one, a COUNT replaces it, because a query needs at least
 * one. Removing a query's only COUNT returns an equal query.
 */
export function removeCalculation(spec: QuerySpec, index: number): QuerySpec {
  const rest = spec.calculations.toSpliced(index, 1);
  const calculations = rest.length > 0 ? rest : [COUNT];

  return { ...spec, calculations, ...keepFitting(spec, calculations, spec.breakdowns) };
}

/**
 * Returns `spec` with `column` as the breakdown at `index`, or the contract's issues when
 * `parseSpec` rejects the result. An index of `spec.breakdowns.length` adds `column` after the last
 * breakdown. An order that sorted by the replaced breakdown sorts by `column` in the result.
 */
export function setBreakdown(
  spec: QuerySpec,
  index: number,
  column: string,
): SpecParsed | SpecRejected {
  const old = spec.breakdowns[index];

  return parseSpec({
    ...spec,
    breakdowns: spec.breakdowns.toSpliced(index, 1, column),
    orders: spec.orders.map((one) =>
      one.op === undefined && one.column === old ? { ...one, column } : one,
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
 * Returns `spec` with `next` as the filter at `index`, or the contract's issues when `parseSpec`
 * rejects the result. An index of `spec.filters.length` adds `next` after the last filter.
 *
 * When `setFilter` adds a query's second filter, it sets the combination to AND. A draft with
 * fewer than two filters can still have its combination set to OR, because a link can include OR
 * and removing a filter leaves the combination unchanged. The builder shows its "Match all" and
 * "Match any" toggle only for two or more filters, so the reader can't see or change that OR.
 */
export function setFilter(
  spec: QuerySpec,
  index: number,
  next: FilterFields,
): SpecParsed | SpecRejected {
  const addsSecond = index === 1 && spec.filters.length === 1;

  return parseSpec({
    ...spec,
    filters: [...spec.filters.slice(0, index), next, ...spec.filters.slice(index + 1)],
    ...(addsSecond ? { filter_combination: FilterCombination.And } : {}),
  });
}

/**
 * Returns `spec` with `next` as the having at `index`, or the contract's issues when `parseSpec`
 * rejects the result. An index of `spec.havings.length` adds `next` after the last having.
 *
 * `parseSpec` rejects a having on a calculation that the query doesn't have. It also rejects a
 * value of the wrong kind, such as a date for COUNT.
 */
export function setHaving(spec: QuerySpec, index: number, next: Having): SpecParsed | SpecRejected {
  return parseSpec({ ...spec, havings: spec.havings.toSpliced(index, 1, next) });
}

/** Returns `spec` without the breakdown at `index`, and without the order that sorts by it. */
export function removeBreakdown(spec: QuerySpec, index: number): QuerySpec {
  const breakdowns = spec.breakdowns.toSpliced(index, 1);

  return { ...spec, breakdowns, ...keepFitting(spec, spec.calculations, breakdowns) };
}

/**
 * Returns the columns that the calculation at `index` can use with `op`. The list leaves out each
 * column that another calculation already uses with `op`, because a query can't repeat a
 * calculation. Pass `spec.calculations.length` as `index` for a new calculation.
 */
export function listColumnChoices(spec: QuerySpec, index: number, op: CalculationOp): Column[] {
  const dataset = datasetOf(spec);
  const allowed = columnsFor(dataset, op);
  const taken = spec.calculations
    .filter((one, at) => at !== index && one.op === op)
    .map((one) => ("column" in one ? one.column : undefined));

  return dataset.columns.filter(({ name }) => allowed.includes(name) && !taken.includes(name));
}

/**
 * Returns the operations that the calculation at `index` can have. The list includes COUNT unless
 * another calculation is a COUNT. It includes every other operation for which `listColumnChoices`
 * returns at least one column.
 */
export function listOperationChoices(spec: QuerySpec, index: number): CalculationOp[] {
  const counted = spec.calculations.some(
    (one, at) => at !== index && one.op === CalculationOp.Count,
  );

  return valuesOf(CalculationOp).filter((op) =>
    op === CalculationOp.Count ? !counted : listColumnChoices(spec, index, op).length > 0,
  );
}

/**
 * Returns the dataset's dimension and date columns that no breakdown other than the one at `index`
 * uses. Pass `spec.breakdowns.length` as `index` for a new breakdown.
 */
export function listBreakdownChoices(spec: QuerySpec, index: number): Column[] {
  const dataset = datasetOf(spec);
  const allowed = breakdownsFor(dataset);
  const taken = spec.breakdowns.filter((_, at) => at !== index);

  return dataset.columns.filter(({ name }) => allowed.includes(name) && !taken.includes(name));
}

/** Resolves to the calculation or the breakdown that an order sorts by. */
export type OrderTarget = Omit<Order, "order">;

/**
 * Returns each calculation and breakdown of the query that no order other than the one at `index`
 * sorts by, calculations first. Pass `spec.orders.length` as `index` for a new order.
 */
export function listOrderChoices(spec: QuerySpec, index: number): OrderTarget[] {
  const getKey = ({ op, column }: OrderTarget): string | undefined =>
    op === undefined ? column : formatCalculationLabel({ op, column });
  const taken = spec.orders.filter((_, at) => at !== index).map(getKey);
  const targets: OrderTarget[] = [
    ...spec.calculations,
    ...spec.breakdowns.map((column) => ({ column })),
  ];

  return targets.filter((one) => !taken.includes(getKey(one)));
}

/** Returns the steps that the spec's dataset and night range allow, shortest first. */
export function listStepChoices(spec: QuerySpec): readonly Granularity[] {
  return granularitiesFor(datasetOf(spec), spec.nights);
}

/** Returns the step that `auto` picks for the spec's dataset and night range. */
export function getAutoStep(spec: QuerySpec): Granularity {
  return (
    granularityOf(datasetOf(spec), { nights: spec.nights, granularity: "auto" }) ??
    Granularity.Month
  );
}

/** Resolves to the first and last night of a range, both included. */
type NightDates = { from: Temporal.PlainDate; to: Temporal.PlainDate };

/**
 * Returns the dates that a range of nights covers. The most recent `last` nights end at
 * `lastNight`, as they do on the server.
 */
export function toNightDates(nights: Nights, lastNight: Temporal.PlainDate): NightDates {
  return "last" in nights
    ? { from: lastNight.subtract({ days: nights.last - 1 }), to: lastNight }
    : { from: Temporal.PlainDate.from(nights.from), to: Temporal.PlainDate.from(nights.to) };
}

/**
 * Returns `dates` as a fixed range, with each date moved inside the imported nights. Before the
 * first import, `imported` is null and the dates stay as they are.
 */
export function toFixedRange({ from, to }: NightDates, imported: AppStatus["nights"]): Nights {
  const moveInside = (date: Temporal.PlainDate): Temporal.PlainDate => {
    if (imported === null) {
      return date;
    }

    if (Temporal.PlainDate.compare(date, imported.first) < 0) {
      return imported.first;
    }

    return Temporal.PlainDate.compare(date, imported.last) > 0 ? imported.last : date;
  };

  return { from: moveInside(from).toString(), to: moveInside(to).toString() };
}

/**
 * Resolves to the query with its new range and the step that `setNights` replaced with `auto`, or
 * null when the step stayed.
 */
export type Ranged = SpecParsed & Pick<Switched, "resetStep">;

/**
 * Returns `spec` with the range `nights`, or the contract's issues when `parseSpec` rejects the
 * range. A step that can't cover the new range becomes `auto`.
 */
export function setNights(spec: QuerySpec, nights: Nights): Ranged | SpecRejected {
  const step = spec.granularity;
  const resetStep =
    step === undefined ||
    step === "auto" ||
    granularitiesFor(datasetOf(spec), nights).includes(step)
      ? null
      : step;

  const parsed = parseSpec({
    ...spec,
    nights,
    ...(resetStep === null ? {} : { granularity: "auto" }),
  });

  return parsed.kind === "parsed" ? { ...parsed, resetStep } : parsed;
}

/** Resolves to a choice in the Step select: `auto`, `none` for totals only, or a step. */
export type StepChoice = Granularity | "auto" | "none";

/** Returns `spec` with the chosen step. `none` removes the step, so the query returns totals only. */
export function setStep(spec: QuerySpec, step: StepChoice): QuerySpec {
  if (step !== "none") {
    return { ...spec, granularity: step };
  }

  const next = { ...spec };
  delete next.granularity;

  return next;
}
