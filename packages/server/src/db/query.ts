// Wraps pg's client.query in a ResultAsync so callers can chain statements with andThen.
import { ResultAsync } from "neverthrow";
import type pg from "pg";

/** Reports a statement that failed. `cause` is the error that pg threw. */
export type QueryError = { kind: "query_failed"; cause: unknown };

/** Matches a client or a pool. Both run each statement on one connection. */
export type Queryable = Pick<pg.ClientBase, "query">;

/** Runs `text` with `values` on `client` and returns `query_failed` when the statement fails. */
export const query = <R extends pg.QueryResultRow = pg.QueryResultRow>(
  client: Queryable,
  text: string,
  values: unknown[] = [],
): ResultAsync<pg.QueryResult<R>, QueryError> =>
  ResultAsync.fromPromise(client.query<R>(text, values), (cause): QueryError => ({
    kind: "query_failed",
    cause,
  }));
