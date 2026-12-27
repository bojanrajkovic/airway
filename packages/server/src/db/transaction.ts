import type pg from "pg";
import type { DerivedSchema } from "@airway/derived/ddl";

/**
 * Calls `runStatements` in one transaction on `client`, with `schema` as the search path. Returns
 * the result of `runStatements`. When a statement fails, rolls back and throws the statement's
 * error.
 *
 * When `schema` is `derived_next`, the commit doesn't wait for Postgres to flush its write-ahead
 * log to disk. A Postgres crash can lose the most recent commits, but the next rebuild starts over
 * anyway.
 */
export async function inTransaction<T>(
  client: pg.ClientBase,
  schema: DerivedSchema,
  runStatements: () => Promise<T>,
): Promise<T> {
  await client.query("begin");

  try {
    await client.query(`set local search_path to ${schema}`);

    if (schema === "derived_next") {
      await client.query("set local synchronous_commit to off");
    }

    const result = await runStatements();
    await client.query("commit");

    return result;
  } catch (error) {
    // A failed rollback mustn't hide the error that caused it.
    await client.query("rollback").catch(() => undefined);

    throw error;
  }
}
