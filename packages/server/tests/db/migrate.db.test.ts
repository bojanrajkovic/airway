import { fileURLToPath } from "node:url";
import { pino } from "pino";
import { expect, onTestFinished } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { NotesMigrator } from "../../src/db/migrate.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";

const { spans } = inMemoryTelemetry();

const folder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const silent = pino({ level: "silent" });

// The tests in this file share one database, so each test first drops the `notes` and `drizzle` schemas.
async function freshPools(databaseUrl: string): Promise<Pools> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists notes cascade; drop schema if exists drizzle cascade",
    );
  });
  const db = createPools({ databaseUrl, readDatabaseUrl: databaseUrl }, silent);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return db;
}

test("applies every migration to a fresh database and skips them all on the second run", async ({
  databaseUrl,
}) => {
  const db = await freshPools(databaseUrl);

  const migrator = new NotesMigrator(db.write.pool, folder, silent);

  expect(await migrator.migrate()).toEqual({ kind: "migrated", applied: 1 });
  expect(await migrator.migrate()).toEqual({ kind: "migrated", applied: 0 });

  const tables = await withClient(
    databaseUrl,
    async (client) => await client.query("select to_regclass('notes.notes') is not null as exists"),
  );

  expect(tables.rows[0]).toEqual({ exists: true });
});

test("returns unknown_migration, sets the span's status to error, and skips every migration when the database has a migration from a newer image", async ({
  databaseUrl,
}) => {
  const db = await freshPools(databaseUrl);
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint); insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-image', 1)",
    );
  });

  spans.reset();

  const result = await new NotesMigrator(db.write.pool, folder, silent).migrate();

  expect(result).toEqual({
    kind: "unknown_migration",
    hashes: ["from-a-newer-image"],
  });
  const span = spans.getFinishedSpans().find(({ name }) => name === "NotesMigrator.migrate");
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.attributes["error.type"]).toBe("unknown_migration");

  const tables = await withClient(
    databaseUrl,
    async (client) => await client.query("select to_regclass('notes.notes') is not null as exists"),
  );

  expect(tables.rows[0]).toEqual({ exists: false });
});
