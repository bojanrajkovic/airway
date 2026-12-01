import { fileURLToPath } from "node:url";
import { pino } from "pino";
import { expect, onTestFinished } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { migrateNotes } from "../../src/db/migrate.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";

const folder = fileURLToPath(new URL("../../../contract/drizzle", import.meta.url));

// The tests in this file share one database, so each test first drops the `notes` and `drizzle` schemas.
async function freshPools(databaseUrl: string): Promise<Pools> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists notes cascade; drop schema if exists drizzle cascade",
    );
  });
  const db = createPools({ databaseUrl }, pino({ level: "silent" }));
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return db;
}

test("applies every migration to a fresh database and skips them all on the second run", async ({
  databaseUrl,
}) => {
  const db = await freshPools(databaseUrl);

  expect((await migrateNotes({ db }, { folder }))._unsafeUnwrap()).toEqual({ applied: 1 });
  expect((await migrateNotes({ db }, { folder }))._unsafeUnwrap()).toEqual({ applied: 0 });

  const tables = await withClient(
    databaseUrl,
    async (client) => await client.query("select to_regclass('notes.notes') is not null as exists"),
  );

  expect(tables.rows[0]).toEqual({ exists: true });
});

test("returns unknown_migration and skips every migration when the database has a migration from a newer image", async ({
  databaseUrl,
}) => {
  const db = await freshPools(databaseUrl);
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint); insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-image', 1)",
    );
  });

  const result = await migrateNotes({ db }, { folder });

  expect(result._unsafeUnwrapErr()).toEqual({
    kind: "unknown_migration",
    hashes: ["from-a-newer-image"],
  });

  const tables = await withClient(
    databaseUrl,
    async (client) => await client.query("select to_regclass('notes.notes') is not null as exists"),
  );

  expect(tables.rows[0]).toEqual({ exists: false });
});
