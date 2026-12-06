import { DATASETS } from "@airway/contract/registry/datasets";
import { Granularity, type Dataset } from "@airway/contract/registry/define";
import {
  CalculationOp,
  DEFAULT_LIMIT,
  FilterCombination,
  granularitiesFor,
  granularityOf,
  parseSpec,
  type Calculation,
  type Filter,
  type Having,
  type Order,
  type QuerySpec,
  type QuerySpecInput,
} from "@airway/contract/query/spec";

/** Returns the query that a page without `?q=` starts from, which counts nights over the last 30. */
export function newQuery(): QuerySpec {
  return {
    v: 1,
    dataset: "nights",
    nights: { last: 30 },
    calculations: [{ op: CalculationOp.Count }],
    filters: [],
    filter_combination: FilterCombination.And,
    breakdowns: [],
    orders: [],
    havings: [],
    limit: DEFAULT_LIMIT,
    granularity: "auto",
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
  const base = { v: 1, dataset, nights: spec.nights };
  // Validates with the contract's `parseSpec`, so only the contract encodes the registry's rules.
  const fits = (clauses: Partial<QuerySpecInput>): boolean =>
    parseSpec({ ...base, ...clauses }).isOk();

  const calculations = spec.calculations.filter((one) => fits({ calculations: [one] }));
  const kept = calculations.length > 0 ? calculations : [{ op: CalculationOp.Count } as const];
  const filters = spec.filters.filter((one) => fits({ filters: [one] }));
  const breakdowns = spec.breakdowns.filter((one) => fits({ breakdowns: [one] }));
  const orders = spec.orders.filter((one) =>
    fits({ calculations: kept, breakdowns, orders: [one] }),
  );
  const havings = spec.havings.filter((one) => fits({ calculations: kept, havings: [one] }));
  const step = spec.granularity;
  const resetStep =
    step === undefined || step === "auto" || fits({ granularity: step }) ? null : step;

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
function datasetOf(spec: QuerySpec): Dataset {
  // A parsed spec's dataset is always in the registry, so the fallback never runs.
  return DATASETS.find(({ name }) => name === spec.dataset) ?? DATASETS[0];
}

/** Returns the steps that the spec's dataset and night range allow, shortest first. */
export function stepChoices(spec: QuerySpec): readonly Granularity[] {
  return granularitiesFor(datasetOf(spec), spec.nights);
}

/** Returns the step that `auto` picks for the spec's dataset and night range. */
export function autoStep(spec: QuerySpec): Granularity {
  return (
    granularityOf(datasetOf(spec), { nights: spec.nights, granularity: "auto" }) ??
    Granularity.Month
  );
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
