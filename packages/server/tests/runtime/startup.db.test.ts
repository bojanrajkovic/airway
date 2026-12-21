import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { poolsForFakeTimers, testApp } from "../support/core.ts";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { NotesMigrator } from "../../src/db/migrate.ts";
import { databaseReasons } from "../../src/db/module.ts";
import type { Pools } from "../../src/db/pools.ts";
import { RETRY } from "../../src/ingest/services/startup.ts";
import { ReadinessCheck } from "../../src/runtime/startup.ts";
import { folderImport, syntheticFolder, type FolderImport } from "../support/cpap-folder.ts";
import { testIngestLoop } from "../support/ingest.ts";

const migrationsFolder = fileURLToPath(new URL("../../../contract/drizzle", import.meta.url));
const lockTimeout = Temporal.Duration.from({ seconds: 5 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Holds a synthetic folder's import and the server's pools. */
type Fresh = { folder: FolderImport; pools: Pools };

/**
 * Drops every schema that startup creates. Returns the server's pools and the import of a
 * 2-night synthetic folder whose night pool reports ready.
 */
async function fresh(databaseUrl: string): Promise<Fresh> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists notes cascade; drop schema if exists drizzle cascade; drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade",
    );
  });

  const base = await folderImport(syntheticFolder(2));
  const db = poolsForFakeTimers(databaseUrl);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return { folder: { ...base, nightPool: { ...base.nightPool, notReady: () => [] } }, pools: db };
}

/** Starts the server's startup work and returns a function that fetches `path` from its app. */
function started(
  { folder, pools }: Fresh,
  migrations = migrationsFolder,
): (path: string) => Promise<Response> {
  const migrator = new NotesMigrator(pools.write.pool, migrations, folder.core.logger, lockTimeout);
  migrator.start();
  const ingest = testIngestLoop(folder, pools.write.pool, lockTimeout);
  ingest.start();
  onTestFinished(async () => {
    await migrator[Symbol.asyncDispose]();
    await ingest[Symbol.asyncDispose]();
  });
  const readiness = new ReadinessCheck([
    { notReady: async () => await databaseReasons(pools.api) },
    folder.nightPool,
    migrator,
    ingest,
  ]);
  const app = testApp(folder.core, pools, {
    webRoot: undefined,
    readiness: async () => await readiness.check(),
  });

  return async (path) => await app.request(path);
}

test("returns 503 from /readyz until the migrations and the rebuild finish, then 200", async ({
  databaseUrl,
}) => {
  const fetch = started(await fresh(databaseUrl));

  expect((await fetch("/readyz")).status).toBe(503);

  await vi.advanceTimersByTimeAsync(0);
  // A rebuild runs before /readyz returns 200, and CI runners are slower than vi.waitFor's default.
  await vi.waitFor(
    async () => {
      expect(await (await fetch("/readyz")).json()).toEqual({ status: "ready" });
    },
    { timeout: 10_000 },
  );

  const nights = await withClient(
    databaseUrl,
    async (client) =>
      await client.query<{ count: number }>("select count(*)::int as count from derived.nights"),
  );

  expect(nights.rows[0]?.count).toBe(2);
});

test("returns 503 with unknown_migration while /healthz returns 200", async ({ databaseUrl }) => {
  const setup = await fresh(databaseUrl);
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint); insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-image', 1)",
    );
  });
  const fetch = started(setup);

  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(
    async () => {
      expect(await (await fetch("/readyz")).json()).toEqual({
        status: "not_ready",
        reasons: [{ kind: "unknown_migration" }],
      });
    },
    { timeout: 10_000 },
  );

  expect((await fetch("/readyz")).status).toBe(503);
  expect((await fetch("/healthz")).status).toBe(200);
});

test("retries a failed migration run after the retry wait", async ({ databaseUrl }) => {
  const setup = await fresh(databaseUrl);
  // The folder starts empty, so the first run fails, and the test fills it before the retry.
  const folder = await mkdtemp(join(tmpdir(), "airway-migrations-"));
  onTestFinished(async () => {
    await rm(folder, { recursive: true, force: true });
  });
  const fetch = started(setup, folder);

  await vi.advanceTimersByTimeAsync(0);
  // Ingest's rebuild runs at the same time, so the list can also hold derived_rebuilding.
  await vi.waitFor(async () => {
    expect(await (await fetch("/readyz")).text()).toContain('{"kind":"migration_failed"}');
  });

  await cp(migrationsFolder, folder, { recursive: true });
  await vi.advanceTimersByTimeAsync(RETRY.total("milliseconds"));
  await vi.waitFor(
    async () => {
      expect(await (await fetch("/readyz")).json()).toEqual({ status: "ready" });
    },
    { timeout: 10_000 },
  );
});
