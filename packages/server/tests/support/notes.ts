import { fileURLToPath } from "node:url";
import { emptyNotes } from "@airway/testing/database";
import { pino } from "pino";
import { onTestFinished } from "vitest";
import { NotesMigrator } from "../../src/db/migrate.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";

const folder = fileURLToPath(new URL("../../../contract/drizzle", import.meta.url));

/**
 * Returns pools on a database whose `notes` schema is migrated and whose notes, short links,
 * and history tables are empty. The tests in a file share one database, so each test starts by
 * emptying the tables.
 */
export async function notesPools(databaseUrl: string): Promise<Pools> {
  const logger = pino({ level: "silent" });
  const db = createPools({ databaseUrl }, logger);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  (await new NotesMigrator(db.write.pool, folder, logger).migrate())._unsafeUnwrap();
  await emptyNotes(databaseUrl);

  return db;
}
