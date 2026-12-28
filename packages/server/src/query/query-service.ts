// Runs builder queries. docs/query.md (Running a query) describes the steps.
import type { BucketRows, BucketSelection } from "@airway/contract/api/procedures";
import { WEB_ROW_LIMIT, type QueryResult } from "@airway/contract/api/query";
import { listFilters } from "@airway/contract/query/condition";
import { countNights, type QuerySpec } from "@airway/contract/query/spec";
import {
  ATTR_AIRWAY_DERIVED_VERSION,
  ATTR_AIRWAY_QUERY_BREAKDOWNS,
  ATTR_AIRWAY_QUERY_CALCULATIONS,
  ATTR_AIRWAY_QUERY_DATASET,
  ATTR_AIRWAY_QUERY_FILTERS,
  ATTR_AIRWAY_QUERY_GRANULARITY,
  ATTR_AIRWAY_QUERY_GROUPS,
  ATTR_AIRWAY_QUERY_HAVINGS,
  ATTR_AIRWAY_QUERY_IN_BUCKET,
  ATTR_AIRWAY_QUERY_NIGHTS,
  ATTR_AIRWAY_QUERY_ORDERS,
  ATTR_AIRWAY_QUERY_ROWS,
  ATTR_AIRWAY_QUERY_SERIES_ROWS,
  ATTR_AIRWAY_QUERY_TRUNCATED,
} from "../attributes.ts";
import { capRows, type QueryRunner, type Ran, type RunRefused, type Statement } from "../db/run.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";
import { compile, type OutputColumn } from "./compile.ts";
import { compileRows, ROW_LIMIT } from "./compile-rows.ts";
import { resolveNights } from "./nights.ts";
import { classifyGroups, toSeriesRows } from "./result.ts";
import { toDisplayRows } from "./units.ts";

const VERSION: Statement = { text: "select derived_version from derived.meta" };

/** Holds a builder result with the `derived_version` of the tables that it was read from. */
type VersionedResult = Ran<QueryResult> & { derivedVersion: number };

// Runs in the place of a statement that the query doesn't need. Its result is empty.
const SKIPPED: Statement = { text: "select 1 where false" };

// The values are in display units, so the stored unit stays on the server.
const toResultColumns = (columns: readonly OutputColumn[]): QueryResult["columns"] =>
  columns.map(({ key, label, kind, unit }) =>
    unit === undefined ? { key, label, kind } : { key, label, kind, unit },
  );

export class QueryService {
  constructor(
    private readonly runner: QueryRunner,
    private readonly clock: () => Temporal.Instant,
    private readonly zone: string,
  ) {}

  /**
   * Runs a parsed spec and returns its groups and its series, in display units, with the
   * `derived_version` of the tables. The statements read one snapshot, so each series row's group
   * is in `groups`. The series has at most `WEB_ROW_LIMIT` rows.
   */
  @Traced()
  async run(spec: QuerySpec, signal: AbortSignal): Promise<VersionedResult | RunRefused> {
    const span = getCurrentSpan();
    const nights = resolveNights(spec.nights, this.clock(), this.zone);
    const { groups: grouped, totals, series, columns } = compile(spec, { zone: this.zone, nights });
    // The series statement ends with its `order by`, so the limit keeps the first rows.
    const capped: Statement =
      series === undefined
        ? SKIPPED
        : {
            text: `${series.statement.text}\nlimit ${String(WEB_ROW_LIMIT + 1)}`,
            values: series.statement.values ?? [],
          };

    span.setAttributes({
      [ATTR_AIRWAY_QUERY_DATASET]: spec.dataset,
      [ATTR_AIRWAY_QUERY_NIGHTS]: countNights(spec.nights),
      [ATTR_AIRWAY_QUERY_FILTERS]: listFilters(spec.where).length,
      [ATTR_AIRWAY_QUERY_BREAKDOWNS]: spec.breakdowns.length,
      [ATTR_AIRWAY_QUERY_CALCULATIONS]: spec.calculations.length,
      [ATTR_AIRWAY_QUERY_HAVINGS]: spec.havings.length,
      [ATTR_AIRWAY_QUERY_ORDERS]: spec.orders.length,
      [ATTR_AIRWAY_QUERY_GRANULARITY]: series?.granularity ?? "none",
    });

    const outcome = await this.runner.run([grouped, totals ?? SKIPPED, capped, VERSION], signal);
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [groupRows, totalRows, seriesRows, versions] = outcome.results;
    const derivedVersion = versions.rows[0]?.[0];
    // Every rebuild writes this row.
    if (typeof derivedVersion !== "number") {
      throw new Error("derived.meta is empty");
    }

    const groups = classifyGroups(toDisplayRows(groupRows.rows, columns), {
      breakdowns: spec.breakdowns.length,
      limit: spec.limit,
    });
    const [totalsAcross = []] = toDisplayRows(
      (totals === undefined ? groupRows : totalRows).rows,
      columns.slice(spec.breakdowns.length),
    );
    const buckets = capRows(seriesRows.rows, WEB_ROW_LIMIT);
    // A series row has the rank and the bucket before its calculations.
    const calculations = [{}, {}, ...columns.slice(spec.breakdowns.length)];
    const truncated = groups.truncated || buckets.truncated;

    span.setAttributes({
      [ATTR_AIRWAY_QUERY_GROUPS]: groups.groups.length,
      [ATTR_AIRWAY_QUERY_SERIES_ROWS]: buckets.rows.length,
      [ATTR_AIRWAY_QUERY_TRUNCATED]: truncated,
      [ATTR_AIRWAY_DERIVED_VERSION]: derivedVersion,
    });

    const result: QueryResult = {
      columns: toResultColumns(columns),
      groups: groups.groups,
      totals: totalsAcross,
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

    return { kind: "ran", result, derivedVersion };
  }

  /**
   * Lists up to `ROW_LIMIT` rows of the group that `selection` names, oldest first and in display
   * units. With a bucket, the rows are in that time bucket of the query's series.
   */
  @Traced()
  async listRows(
    selection: BucketSelection,
    signal: AbortSignal,
  ): Promise<Ran<BucketRows> | RunRefused> {
    const span = getCurrentSpan();
    const { spec } = selection;
    const nights = resolveNights(spec.nights, this.clock(), this.zone);
    const { statement, columns } = compileRows(selection, { zone: this.zone, nights });

    span.setAttributes({
      [ATTR_AIRWAY_QUERY_DATASET]: spec.dataset,
      [ATTR_AIRWAY_QUERY_FILTERS]: listFilters(spec.where).length,
      [ATTR_AIRWAY_QUERY_BREAKDOWNS]: spec.breakdowns.length,
      [ATTR_AIRWAY_QUERY_IN_BUCKET]: selection.bucket !== undefined,
    });

    const outcome = await this.runner.run([statement], signal);
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [found] = outcome.results;
    const { rows, truncated } = capRows(found.rows, ROW_LIMIT);

    span.setAttributes({
      [ATTR_AIRWAY_QUERY_ROWS]: rows.length,
      [ATTR_AIRWAY_QUERY_TRUNCATED]: truncated,
    });

    // Every dataset has a `night` column. The `nights` dataset has no `ts` column.
    const nightAt = columns.findIndex(({ key }) => key === "night");
    const instantAt = columns.findIndex(({ key }) => key === "ts");

    return {
      kind: "ran",
      result: {
        columns: toResultColumns(columns),
        rows: toDisplayRows(rows, columns).flatMap((values) => {
          const night = values[nightAt];
          const ts = values[instantAt];

          return night instanceof Temporal.PlainDate
            ? [{ night, ts: ts instanceof Temporal.Instant ? ts : null, values }]
            : [];
        }),
        truncated,
      },
    };
  }
}
