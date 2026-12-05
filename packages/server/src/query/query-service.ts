// Runs builder queries. docs/query.md (Running a query) describes the steps and the result.
import type { BucketRows, BucketSelection } from "@airway/contract/api/procedures";
import { WEB_ROW_LIMIT, type QueryResult } from "@airway/contract/api/query";
import { nightCount, type QuerySpec } from "@airway/contract/query/spec";
import { err, ok, type Result, type ResultAsync } from "neverthrow";
import { inSpanAsync } from "../telemetry.ts";
import { compile, type OutputColumn } from "./compile.ts";
import { compileRows, ROW_LIMIT } from "./compile-rows.ts";
import { resolveNights } from "./nights.ts";
import { classifyGroups, toSeriesRows } from "./result.ts";
import { capRows, type QueryRunner, type RunError, type Statement } from "./run.ts";
import { toDisplayRows } from "./units.ts";

const VERSION: Statement = { text: "select derived_version from derived.meta" };

/** Holds a builder result with the `derived_version` of the tables that it was read from. */
export type VersionedResult = { result: QueryResult; derivedVersion: number };

type Versioned = Result<VersionedResult, RunError>;

// A query without a series runs this statement in the series statement's place. Its result is empty.
const NO_SERIES: Statement = { text: "select 1 where false" };

// The values are in display units, so the stored unit stays on the server.
const described = (columns: readonly OutputColumn[]): QueryResult["columns"] =>
  columns.map(({ key, label, kind, unit }) =>
    unit === undefined ? { key, label, kind } : { key, label, kind, unit },
  );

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
   * Runs a parsed spec and returns its groups and its series, in display units, with the
   * `derived_version` of the tables. The statements read one snapshot, so each series row's group
   * is in `groups`. The series has at most `WEB_ROW_LIMIT` rows.
   */
  run(spec: QuerySpec, signal: AbortSignal): ResultAsync<VersionedResult, RunError> {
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

      const statements = [totals, capped, VERSION] as const;

      return this.#runner.run(statements, signal).andThen((results): Versioned => {
        const [totalRows, seriesRows, versions] = results;
        const derivedVersion = versions.rows[0]?.[0];
        // Every rebuild writes this row.
        if (typeof derivedVersion !== "number") {
          return err({ kind: "sql_error", message: "derived.meta is empty" });
        }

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
          "airway.derived_version": derivedVersion,
        });

        const result: QueryResult = {
          columns: described(columns),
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

        return ok({ result, derivedVersion });
      });
    });
  }

  /**
   * Lists up to `ROW_LIMIT` rows of the group that `selection` names, oldest first and in display
   * units. With a bucket, the rows are in that time bucket of the query's series.
   */
  rows(selection: BucketSelection, signal: AbortSignal): ResultAsync<BucketRows, RunError> {
    return inSpanAsync("query.rows", (span) => {
      const { spec } = selection;
      const nights = resolveNights(spec.nights, this.#clock(), this.#zone);
      const { statement, columns } = compileRows(selection, { zone: this.#zone, nights });

      span.setAttributes({
        "airway.query.pool": this.#runner.pool,
        "airway.query.dataset": spec.dataset,
        "airway.query.filters": spec.filters.length,
        "airway.query.breakdowns": spec.breakdowns.length,
        "airway.query.in_bucket": selection.bucket !== undefined,
      });

      return this.#runner.run([statement], signal).map(([result]) => {
        const { rows, truncated } = capRows(result.rows, ROW_LIMIT);

        span.setAttributes({
          "airway.query.rows": rows.length,
          "airway.query.truncated": truncated,
        });

        // Every dataset has a `night` column. The `nights` dataset has no `ts` column.
        const nightAt = columns.findIndex(({ key }) => key === "night");
        const instantAt = columns.findIndex(({ key }) => key === "ts");

        return {
          columns: described(columns),
          rows: toDisplayRows(rows, columns).flatMap((values) => {
            const night = values[nightAt];
            const ts = values[instantAt];

            return night instanceof Temporal.PlainDate
              ? [{ night, ts: ts instanceof Temporal.Instant ? ts : null, values }]
              : [];
          }),
          truncated,
        };
      });
    });
  }
}
