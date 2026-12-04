import { fileURLToPath } from "node:url";
import { withClient } from "@airway/testing/postgres";
import { pino } from "pino";
import { onTestFinished } from "vitest";
import { migrateNotes } from "../../src/db/migrate.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";

const folder = fileURLToPath(new URL("../../../contract/drizzle", import.meta.url));

/**
 * Returns pools on a database whose `notes` schema is migrated and whose notes, short links,
 * and history tables are empty. The tests in a file share one database, so each test starts by
 * emptying the tables.
 */
export async function notesPools(databaseUrl: string): Promise<Pools> {
  const db = createPools({ databaseUrl }, pino({ level: "silent" }));
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  (await migrateNotes({ db }, { folder }))._unsafeUnwrap();
  await withClient(databaseUrl, async (client) => {
    await client.query("truncate notes.query_history, notes.short_links, notes.notes cascade");
  });

  return db;
}
