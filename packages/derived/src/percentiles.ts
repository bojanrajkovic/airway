import { PercentileSignal, Period } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import type { DerivedSchema } from "./ddl.ts";

/**
 * Selects one column per percentile signal, named after the signal. Each column is a two-element
 * array of the signal's P50 and P95, or null when the group has no value for the signal.
 *
 * A query aggregates with this list, then turns the columns into rows with `SIGNAL_ROWS`. If a
 * query turns each sample into one row per signal before it aggregates, Postgres spends most of the
 * query's time sorting those rows by signal. Because both fractions are in one array, Postgres
 * sorts each signal's values once for both percentiles.
 */
export const SIGNAL_PERCENTILES = valuesOf(PercentileSignal)
  .map(
    (signal) => `percentile_cont(array[0.5, 0.95]) within group (order by ${signal}) as ${signal}`,
  )
  .join(",\n  ");
/**
 * Turns the columns that `SIGNAL_PERCENTILES` selects into one row per signal, with the columns
 * `signal`, `p50`, and `p95`. Leaves out a signal whose column is null. Append `SIGNAL_ROWS` after a
 * subquery in the `from` clause that selects the `SIGNAL_PERCENTILES` columns.
 */
export const SIGNAL_ROWS = `cross join lateral (
  select signal, p[1] as p50, p[2] as p95
  from (values ${valuesOf(PercentileSignal)
    .map((signal) => `('${signal}', ${signal})`)
    .join(", ")}) as signals (signal, p)
  where p is not null
) as percentiles`;

/**
 * Returns the SQL that rebuilds all of `period_percentiles` from `samples`. It deletes every row,
 * then computes the P50 and P95 of each percentile signal for every week and month that has samples.
 * Weeks start on Monday. The statement uses `percentile_cont`, so the stored values equal the
 * percentiles that a query computes from the same samples.
 */
export function rebuildAllPercentiles(schema: DerivedSchema): string {
  const periods = valuesOf(Period)
    .map((period) => `('${period}', date_trunc('${period}', night::timestamp)::date)`)
    .join(", ");

  return `
delete from ${schema}.period_percentiles;
insert into ${schema}.period_percentiles (period, period_start, signal, p50, p95)
select period, period_start, signal, p50, p95
from (
  select period, period_start,
    ${SIGNAL_PERCENTILES}
  from ${schema}.samples
  cross join lateral (values ${periods}) as periods (period, period_start)
  group by period, period_start
) as by_period
${SIGNAL_ROWS};
`;
}

/**
 * Returns the SQL that fills one part of `period_percentiles` from `samples`. The caller must empty
 * the table first. The SQL numbers the weeks and months in the `nights` table, and computes the
 * percentiles of each period whose number, modulo `parts`, equals `part`. Running every part from 0 to
 * `parts - 1` stores the same rows as `rebuildAllPercentiles`.
 *
 * `percentile_cont` runs on one core per statement, so a rebuild runs the parts at the same time
 * on separate connections. A poll that recomputes every period runs part 0 of 1 in the transaction
 * that empties the table.
 */
export function rebuildPercentilesPart(schema: DerivedSchema, part: number, parts: number): string {
  const periods = valuesOf(Period)
    .map((period) => `('${period}')`)
    .join(", ");

  return `
insert into ${schema}.period_percentiles (period, period_start, signal, p50, p95)
select period, period_start, signal, p50, p95
from (
  select numbered.period, numbered.period_start,
    ${SIGNAL_PERCENTILES}
  from (
    select period, period_start, row_number() over (order by period_start, period) as n
    from (
      select distinct period, date_trunc(period, night::timestamp)::date as period_start
      from ${schema}.nights
      cross join (values ${periods}) as p (period)
    ) as periods
  ) as numbered
  join ${schema}.samples
    on samples.night >= numbered.period_start
    and samples.night < numbered.period_start + ('1 ' || numbered.period)::interval
  where numbered.n % ${String(parts)} = ${String(part)}
  group by numbered.period, numbered.period_start
) as by_period
${SIGNAL_ROWS};
`;
}

/**
 * Returns the SQL that recomputes the `period_percentiles` rows for each week and month that
 * contains one of `nights`. The SQL deletes those rows, then inserts new rows computed only from the
 * samples inside those periods. It computes each period once and stores the same values that
 * `rebuildAllPercentiles` stores.
 */
export function recomputePeriodPercentiles(
  schema: DerivedSchema,
  nights: readonly [Temporal.PlainDate, ...Temporal.PlainDate[]],
): string {
  const dates = nights.map((night) => `'${night.toString()}'`).join(", ");
  const periods = valuesOf(Period)
    .map((period) => `('${period}')`)
    .join(", ");
  const touched = `with touched (period, period_start) as (
  select distinct period, date_trunc(period, night::timestamp)::date
  from unnest(array[${dates}]::date[]) as nights (night)
  cross join (values ${periods}) as p (period)
)`;

  return `
${touched}
delete from ${schema}.period_percentiles
where (period, period_start) in (select period, period_start from touched);
${touched}
insert into ${schema}.period_percentiles (period, period_start, signal, p50, p95)
select period, period_start, signal, p50, p95
from (
  select touched.period, touched.period_start,
    ${SIGNAL_PERCENTILES}
  from touched
  join ${schema}.samples
    on samples.night >= touched.period_start
    and samples.night < touched.period_start + ('1 ' || touched.period)::interval
  group by touched.period, touched.period_start
) as by_period
${SIGNAL_ROWS};
`;
}
