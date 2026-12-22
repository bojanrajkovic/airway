import type pg from "pg";
import type { DerivedSchema } from "@airway/derived/ddl";

/**
 * Runs `statements` in one transaction on `client`, with `schema` as the search path. When a
 * statement fails, rolls back and throws the statement's error.
 */
export async function inTransaction(
  client: pg.ClientBase,
  schema: DerivedSchema,
  statements: () => Promise<void>,
): Promise<void> {
  await client.query("begin");

  try {
    await client.query(`set local search_path to ${schema}`);
    await statements();
    await client.query("commit");
  } catch (error) {
    // A failed rollback mustn't hide the error that caused it.
    await client.query("rollback").catch(() => undefined);

    throw error;
  }
}
