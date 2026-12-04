import { valuesOf } from "../enum.ts";
import type { DerivedSchema } from "./ddl.ts";
import { PercentileSignal, Period } from "./values.ts";

/** Pairs each percentile signal's name with its `samples` column, as the rows of a SQL `values` list. */
export const SIGNAL_VALUES = valuesOf(PercentileSignal)
  .map((signal) => `('${signal}', ${signal})`)
  .join(", ");
/** Selects the P50 and P95 of `value`. */
export const P50_P95 = `percentile_cont(0.5) within group (order by value),
  percentile_cont(0.95) within group (order by value)`;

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
select period, period_start, signal, ${P50_P95}
from ${schema}.samples
cross join lateral (values ${periods}) as periods (period, period_start)
cross join lateral (values ${SIGNAL_VALUES}) as signals (signal, value)
where value is not null
group by period, period_start, signal;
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
select touched.period, touched.period_start, signal, ${P50_P95}
from touched
join ${schema}.samples
  on samples.night >= touched.period_start
  and samples.night < touched.period_start + ('1 ' || touched.period)::interval
cross join lateral (values ${SIGNAL_VALUES}) as signals (signal, value)
where value is not null
group by touched.period, touched.period_start, signal;
`;
}
