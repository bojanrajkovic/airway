import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { MIGRATION_RETRY } from "../../src/db/migrate.ts";
import { DbModule } from "../../src/db/module.ts";
import { IngestModule } from "../../src/ingest/module.ts";
import { Server, type ServerParts } from "../../src/runtime/bootstrap.ts";
import { folderImport, syntheticFolder } from "../support/cpap-folder.ts";

const migrations = fileURLToPath(new URL("../../drizzle", import.meta.url));
const lockTimeout = Temporal.Duration.from({ seconds: 5 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Returns a stub with the `NightWorkers` methods that `Server` calls. As in `NightWorkers`,
 * `notReady()` returns `night_workers_not_ready` until `start()` and then `warmUp()` have run.
 */
function stubNightWorkers(): ServerParts["nightWorkers"] {
  let started = false;
  let warm = false;

  return {
    start: () => {
      started = true;
    },
    warmUp: async () => {
      warm = started;
      await Promise.resolve();
    },
    notReady: () => (warm ? [] : [{ kind: "night_workers_not_ready" }]),
    [Symbol.asyncDispose]: async () => {
      await Promise.resolve();
    },
  };
}

/**
 * Drops every schema that startup creates, and builds a `Server` that imports a 2-night synthetic
 * folder. The server computes nights in the test's thread and listens on a port that the OS assigns.
 * Its query pools connect to `readDatabaseUrl`.
 */
async function freshServer(
  databaseUrl: string,
  { readDatabaseUrl = databaseUrl, migrationsFolder = migrations } = {},
): Promise<Server> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists notes cascade; drop schema if exists drizzle cascade; drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade",
    );
  });

  const folder = await folderImport(syntheticFolder(2));
  const core = {
    ...folder.core,
    config: { ...folder.core.config, databaseUrl, readDatabaseUrl, port: 0 },
  };
  const db = new DbModule(core, { migrationsFolder, connectionTimeoutMillis: 0, lockTimeout });
  const ingest = new IngestModule(core, db.write.pool, folder.nights, lockTimeout);

  return new Server(core, { db, nightWorkers: stubNightWorkers(), ingest }, { webRoot: undefined });
}

test("returns 503 from /readyz until the migrations and the rebuild finish, then 200", async ({
  databaseUrl,
}) => {
  await using server = await freshServer(databaseUrl);

  // On a slow runner, the first /readyz response can include database_unreachable, because the pool
  // is still connecting.
  await vi.waitFor(
    async () => {
      expect(await (await server.app.request("/readyz")).json()).toEqual({
        status: "not_ready",
        reasons: [
          { kind: "night_workers_not_ready" },
          { kind: "notes_migrating" },
          { kind: "derived_rebuilding" },
        ],
      });
    },
    { timeout: 10_000 },
  );

  server.start();

  expect((await server.app.request("/readyz")).status).toBe(503);

  await vi.advanceTimersByTimeAsync(0);
  // A rebuild runs before /readyz returns 200, and CI runners are slower than vi.waitFor's default.
  await vi.waitFor(
    async () => {
      expect(await (await server.app.request("/readyz")).json()).toEqual({ status: "ready" });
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

test("returns 503 with derived_unreadable while the read server lacks the derived tables", async ({
  databaseUrl,
}) => {
  // The `postgres` database on the same server stands in for a standby that hasn't received the
  // rebuild's tables.
  const readUrl = new URL(databaseUrl);
  readUrl.pathname = "/postgres";
  await using server = await freshServer(databaseUrl, { readDatabaseUrl: readUrl.href });
  server.start();

  const before = await (await server.app.request("/readyz")).text();
  expect(before).toContain("derived_rebuilding");
  expect(before).not.toContain("derived_unreadable");

  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(
    async () => {
      expect(await (await server.app.request("/readyz")).json()).toEqual({
        status: "not_ready",
        reasons: [{ kind: "derived_unreadable" }],
      });
    },
    { timeout: 10_000 },
  );
});

test("returns 503 with unknown_migration while /healthz returns 200", async ({ databaseUrl }) => {
  await using server = await freshServer(databaseUrl);
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint); insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-image', 1)",
    );
  });
  server.start();

  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(
    async () => {
      expect(await (await server.app.request("/readyz")).json()).toEqual({
        status: "not_ready",
        reasons: [{ kind: "unknown_migration" }],
      });
    },
    { timeout: 10_000 },
  );

  expect((await server.app.request("/readyz")).status).toBe(503);
  expect((await server.app.request("/healthz")).status).toBe(200);
});

test("retries a failed migration run after the retry wait", async ({ databaseUrl }) => {
  // The folder starts empty, so the first run fails, and the test fills it before the retry.
  const folder = await mkdtemp(join(tmpdir(), "airway-migrations-"));
  onTestFinished(async () => {
    await rm(folder, { recursive: true, force: true });
  });
  await using server = await freshServer(databaseUrl, { migrationsFolder: folder });
  server.start();

  await vi.advanceTimersByTimeAsync(0);
  // Ingest's rebuild runs at the same time, so the list can also hold derived_rebuilding.
  await vi.waitFor(async () => {
    expect(await (await server.app.request("/readyz")).text()).toContain(
      '{"kind":"migration_failed"}',
    );
  });

  await cp(migrations, folder, { recursive: true });
  await vi.advanceTimersByTimeAsync(MIGRATION_RETRY.total("milliseconds"));
  await vi.waitFor(
    async () => {
      expect(await (await server.app.request("/readyz")).json()).toEqual({ status: "ready" });
    },
    { timeout: 10_000 },
  );
});
