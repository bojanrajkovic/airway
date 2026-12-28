// Generates random valid specs from the registry. Property tests check a property such as
// "parsing a parsed spec changes nothing" against thousands of these specs instead of a few
// written by hand. The tests cover a new column or operation without any new test code.
import * as fc from "fast-check";
import { isOneOf, valuesOf } from "../enum.ts";
import { DATASETS } from "../registry/datasets.ts";
import {
  Comparison,
  Membership,
  NullCheck,
  operationsFor,
  type Column,
  type Dataset,
} from "../registry/define.ts";
import { buildGroup, type Condition } from "./condition.ts";
import {
  breakdownsFor,
  getCalculationKind,
  formatCalculationLabel,
  CalculationOp,
  columnsFor,
  granularitiesFor,
  LIMITS,
  querySpec,
  SortOrder,
  type Calculation,
  type Filter,
  type QuerySpec,
  type QuerySpecInput,
} from "./spec.ts";

const moment = fc.date({
  min: new Date("2020-01-01T00:00:00Z"),
  max: new Date("2035-12-31T23:59:59Z"),
  noInvalidDate: true,
});
const instant = moment.map((value) => value.toISOString());
const date = instant.map((text) => text.slice(0, 10));
// JSON writes -0 as 0, so a spec containing -0 would change when it's encoded in a link.
const number = fc
  .double({ noNaN: true, noDefaultInfinity: true })
  .map((value) => (value === 0 ? 0 : value));
const VALUES = { number, integer: fc.maxSafeInteger(), timestamp: instant, date };

function valueOf(column: Column): fc.Arbitrary<number | string | boolean> {
  if (column.kind === "boolean") {
    return fc.boolean();
  }

  return column.kind === "enum" ? fc.constantFrom(...column.values) : VALUES[column.kind];
}

function filterOf(column: Column): fc.Arbitrary<Filter> {
  const { name } = column;

  return fc.constantFrom(...operationsFor(column)).chain((op): fc.Arbitrary<Filter> => {
    if (isOneOf(valuesOf(NullCheck), op)) {
      return fc.constant({ column: name, op });
    }

    return isOneOf(valuesOf(Membership), op)
      ? fc
          .array(valueOf(column), { minLength: 1, maxLength: LIMITS.list })
          .map((value) => ({ column: name, op, value }))
      : valueOf(column).map((value) => ({ column: name, op, value }));
  });
}

/**
 * Generates a flat group of up to `LIMITS.filters` filters, or groups nested up to `LIMITS.levels`
 * deep. A nested condition has at most 4 × 2 × 2 filters, so it never
 * exceeds `LIMITS.filters`.
 */
function conditionOf(filter: fc.Arbitrary<Filter>): fc.Arbitrary<Condition> {
  const groupOf = (member: fc.Arbitrary<Condition>, maxLength: number): fc.Arbitrary<Condition> =>
    fc
      .record({
        word: fc.constantFrom("and" as const, "or" as const),
        members: fc.array(member, { minLength: 1, maxLength }),
      })
      .map(buildGroup);
  const inner = groupOf(filter, 2);
  const middle = groupOf(fc.oneof(filter, inner), 2);

  return fc.oneof(
    filter,
    groupOf(filter, LIMITS.filters),
    groupOf(fc.oneof(filter, inner, middle), 4),
  );
}

function calculationOf(dataset: Dataset): fc.Arbitrary<Calculation> {
  return fc
    .constantFrom(...valuesOf(CalculationOp))
    .chain((op): fc.Arbitrary<Calculation> =>
      op === CalculationOp.Count
        ? fc.constant({ op })
        : fc.constantFrom(...columnsFor(dataset, op)).map((column) => ({ op, column })),
    );
}

const direction = fc.option(fc.constantFrom(...valuesOf(SortOrder)), {
  nil: undefined,
});

/** Generates orders and havings that refer to the given calculations and breakdowns. */
function generateReferences(
  dataset: Dataset,
  calculations: readonly Calculation[],
  breakdowns: readonly string[],
): fc.Arbitrary<Pick<QuerySpecInput, "orders" | "havings">> {
  const orderable = [...calculations, ...breakdowns.map((column) => ({ column }))];
  const orders = fc
    .shuffledSubarray(orderable)
    .chain((chosen) =>
      fc.tuple(
        ...chosen.map((reference) =>
          direction.map((order) => (order === undefined ? reference : { ...reference, order })),
        ),
      ),
    );
  const having = fc
    .constantFrom(...calculations)
    .chain(({ op, ...column }) =>
      fc
        .tuple(
          fc.constantFrom(...valuesOf(Comparison)),
          VALUES[getCalculationKind(dataset, { op, ...column })],
        )
        .map(([comparison, value]) => ({ calculate_op: op, ...column, op: comparison, value })),
    );

  return fc.record(
    {
      orders,
      havings: fc.array(having, { maxLength: LIMITS.havings }),
    },
    { requiredKeys: [] },
  );
}

const length = fc.oneof(
  fc.integer({ min: 1, max: 31 }),
  fc.integer({ min: 1, max: LIMITS.nights }),
);

function specOf(dataset: Dataset): fc.Arbitrary<QuerySpecInput> {
  const filter = fc.constantFrom(...dataset.columns).chain(filterOf);
  const breakdowns = breakdownsFor(dataset);
  const clauses = fc.record(
    {
      v: fc.constant(2 as const),
      dataset: fc.constant(dataset.name),
      // Short ranges come up as often as long ones, so the tests also cover the fine granularities.
      nights: fc.oneof(
        fc.record({ last: length }),
        fc.tuple(date, length).map(([from, nights]) => ({
          from,
          to: Temporal.PlainDate.from(from)
            .add({ days: nights - 1 })
            .toString(),
        })),
      ),
      calculations: fc.uniqueArray(calculationOf(dataset), {
        minLength: 1,
        maxLength: LIMITS.calculations,
        selector: formatCalculationLabel,
      }),
      where: conditionOf(filter),
      breakdowns: fc.shuffledSubarray(breakdowns, {
        maxLength: Math.min(LIMITS.breakdowns, breakdowns.length),
      }),
      limit: fc.integer({ min: 1, max: LIMITS.limit }),
    },
    { requiredKeys: ["v", "dataset", "nights"] },
  );

  return clauses.chain((spec) =>
    fc
      .tuple(
        generateReferences(
          dataset,
          spec.calculations ?? [{ op: CalculationOp.Count }],
          spec.breakdowns ?? [],
        ),
        fc.record(
          {
            granularity: fc.constantFrom(
              ...granularitiesFor(dataset, spec.nights),
              "auto" as const,
            ),
          },
          { requiredKeys: [] },
        ),
      )
      .map(([named, step]) => ({ ...spec, ...named, ...step })),
  );
}

/**
 * Generates a valid spec as a person or an agent might write it. Each optional part may be
 * missing.
 */
export const specInput: fc.Arbitrary<QuerySpecInput> = fc.oneof(...DATASETS.map(specOf));

/** Generates a spec with `specInput` and parses it, so every default is filled in. */
export const spec: fc.Arbitrary<QuerySpec> = specInput.map((input) => querySpec.parse(input));
