// Runs one raw SQL statement from the SQL view or an agent. docs/query.md (Raw SQL) describes what
// runs and what comes back.
import type { ResultAsync } from "neverthrow";
import type { SqlResult } from "@airway/contract/api/sql";
import {
  ATTR_AIRWAY_SQL_POOL,
  ATTR_AIRWAY_SQL_ROWS,
  ATTR_AIRWAY_SQL_TRUNCATED,
} from "../attributes.ts";
import { kindOf } from "../db/pools.ts";
import { capRows, wrapStatement, type QueryRunner, type RunError } from "../query/run.ts";
import { inSpanAsync } from "../telemetry.ts";

export type RunSql = {
  /** Limits the result to this many rows. */
  cap: number;
  signal: AbortSignal;
};

export class SqlService {
  constructor(private readonly runner: QueryRunner) {}

  /**
   * Runs `text` read-only and returns at most `cap` rows, in stored units. Only a statement that
   * works inside `select * from (...)` runs, so EXPLAIN and SHOW return Postgres's syntax error.
   */
  run(text: string, { cap, signal }: RunSql): ResultAsync<SqlResult, RunError> {
    return inSpanAsync("sql.run", (span) => {
      span.setAttribute(ATTR_AIRWAY_SQL_POOL, this.runner.pool);

      // A trailing semicolon would end the subquery that wrapStatement puts the text in.
      const sql = text.replace(/[\s;]+$/v, "");

      return this.runner.run([{ text: wrapStatement(sql, cap) }], signal).map(([result]) => {
        const { rows, truncated } = capRows(result.rows, cap);

        span.setAttribute(ATTR_AIRWAY_SQL_ROWS, rows.length);
        span.setAttribute(ATTR_AIRWAY_SQL_TRUNCATED, truncated);

        return {
          columns: result.fields.map(({ name, dataTypeID }) => ({
            name,
            kind: kindOf(dataTypeID),
          })),
          rows,
          truncated,
        };
      });
    });
  }
}
