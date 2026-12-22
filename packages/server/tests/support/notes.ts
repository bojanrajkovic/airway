import { emptyNotes } from "@airway/testing/database";
import { onTestFinished } from "vitest";
import type { DbModule } from "../../src/db/module.ts";
import { testDb } from "./core.ts";

/**
 * Migrates the `notes` schema, empties the notes, short links, and query history tables, and
 * returns a `DbModule` for the database. The tests in a file share one database, so each test
 * starts by calling this function.
 */
export async function notesDb(databaseUrl: string): Promise<DbModule> {
  const db = testDb(databaseUrl);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  (await db.migrator.migrate())._unsafeUnwrap();
  await emptyNotes(databaseUrl);

  return db;
}
