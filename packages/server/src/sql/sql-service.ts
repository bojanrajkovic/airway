// Runs one raw SQL statement from the SQL view or an agent. docs/query.md (Raw SQL) describes what
// runs and what comes back.
import type { SqlResult } from "@airway/contract/api/sql";
import { ATTR_AIRWAY_SQL_ROWS, ATTR_AIRWAY_SQL_TRUNCATED } from "../attributes.ts";
import { kindOf } from "../db/pools.ts";
import { capRows, wrapStatement, type QueryRunner, type Ran, type RunRefused } from "../db/run.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";
import { findStoredUnit, LIST_COLUMNS } from "./column-units.ts";

type RunSql = {
  /** Limits the result to this many rows. */
  cap: number;
  signal: AbortSignal;
};

export class SqlService {
  constructor(private readonly runner: QueryRunner) {}

  /**
   * Runs `text` read-only and returns at most `cap` rows, in stored units. The result includes the
   * stored unit of each metric that `text` selects unchanged. Only a statement that works inside
   * `select * from (...)` runs, so EXPLAIN and SHOW return Postgres's syntax error.
   */
  @Traced()
  async run(text: string, { cap, signal }: RunSql): Promise<Ran<SqlResult> | RunRefused> {
    const span = getCurrentSpan();

    // A trailing semicolon would end the subquery that wrapStatement puts the text in.
    const sql = text.replace(/[\s;]+$/v, "");

    const outcome = await this.runner.run(
      [{ text: wrapStatement(sql, cap) }, LIST_COLUMNS],
      signal,
      { brokenSqlLevel: "info" },
    );
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const [{ fields, rows: found }, derivedColumns] = outcome.results;
    const { rows, truncated } = capRows(found, cap);

    span.setAttribute(ATTR_AIRWAY_SQL_ROWS, rows.length);
    span.setAttribute(ATTR_AIRWAY_SQL_TRUNCATED, truncated);

    return {
      kind: "ran",
      result: {
        columns: fields.map((field) => {
          const unit = findStoredUnit(field, derivedColumns.rows);

          return {
            name: field.name,
            kind: kindOf(field.dataTypeID),
            ...(unit === undefined ? {} : { unit }),
          };
        }),
        rows,
        truncated,
      },
    };
  }
}
