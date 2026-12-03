// Runs builder queries. docs/query.md (Running a query) describes the steps and the result.
import { WEB_ROW_LIMIT, type QueryResult } from "@airway/contract/api/query";
import { nightCount, type QuerySpec } from "@airway/contract/query/spec";
import type { ResultAsync } from "neverthrow";
import { inSpanAsync } from "../telemetry.ts";
import { compile } from "./compile.ts";
import { resolveNights } from "./nights.ts";
import { classifyGroups, toSeriesRows } from "./result.ts";
import { capRows, type QueryRunner, type RunError, type Statement } from "./run.ts";
import { toDisplayRows } from "./units.ts";

// A query without a series runs this statement in the series statement's place. Its result is empty.
const NO_SERIES: Statement = { text: "select 1 where false" };

export class QueryService {
  readonly #runner: QueryRunner;
  readonly #clock: () => Temporal.Instant;
  readonly #zone: string;

  constructor(runner: QueryRunner, clock: () => Temporal.Instant, zone: string) {
    this.#runner = runner;
    this.#clock = clock;
    this.#zone = zone;
  }

  /**
   * Runs a parsed spec and returns its groups and its series, in display units. Both statements
   * read one snapshot, so each series row's group is in `groups`. The series has at most
   * `WEB_ROW_LIMIT` rows.
   */
  run(spec: QuerySpec, signal: AbortSignal): ResultAsync<QueryResult, RunError> {
    return inSpanAsync("query.run", (span) => {
      const nights = resolveNights(spec.nights, this.#clock(), this.#zone);
      const { totals, series, columns } = compile(spec, { zone: this.#zone, nights });
      // The series statement ends with its `order by`, so the limit keeps the first rows.
      const capped: Statement =
        series === undefined
          ? NO_SERIES
          : {
              text: `${series.statement.text}\nlimit ${String(WEB_ROW_LIMIT + 1)}`,
              values: series.statement.values ?? [],
            };

      span.setAttributes({
        "airway.query.pool": this.#runner.pool,
        "airway.query.dataset": spec.dataset,
        "airway.query.nights": nightCount(spec.nights),
        "airway.query.filters": spec.filters.length,
        "airway.query.breakdowns": spec.breakdowns.length,
        "airway.query.calculations": spec.calculations.length,
        "airway.query.havings": spec.havings.length,
        "airway.query.orders": spec.orders.length,
        "airway.query.granularity": series?.granularity ?? "none",
      });

      return this.#runner.run([totals, capped], signal).map(([totalRows, seriesRows]) => {
        const groups = classifyGroups(toDisplayRows(totalRows.rows, columns), {
          breakdowns: spec.breakdowns.length,
          limit: spec.limit,
        });
        const buckets = capRows(seriesRows.rows, WEB_ROW_LIMIT);
        // A series row has the rank and the bucket before its calculations.
        const calculations = [{}, {}, ...columns.slice(spec.breakdowns.length)];
        const truncated = groups.truncated || buckets.truncated;

        span.setAttributes({
          "airway.query.groups": groups.groups.length,
          "airway.query.series_rows": buckets.rows.length,
          "airway.query.truncated": truncated,
        });

        return {
          // The stored unit stays on the server, because the values are now in display units.
          columns: columns.map(({ key, label, kind, unit }) =>
            unit === undefined ? { key, label, kind } : { key, label, kind, unit },
          ),
          groups: groups.groups,
          ...(series === undefined
            ? {}
            : {
                series: {
                  granularity: series.granularity,
                  rows: toSeriesRows(toDisplayRows(buckets.rows, calculations)),
                },
              }),
          nights,
          truncated,
        };
      });
    });
  }
}
