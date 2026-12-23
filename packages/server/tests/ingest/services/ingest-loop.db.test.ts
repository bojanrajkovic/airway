import { rm } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";
import { testDb } from "../../support/core.ts";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import { DERIVED_VERSION, buildDerivedTables } from "@airway/derived/ddl";
import { test, withClient } from "@airway/testing/postgres";
import { withAdvisoryLock } from "../../../src/db/lock.ts";
import { POLL_INTERVAL } from "../../../src/ingest/services/poller.ts";
import { getDerivedReasons } from "../../../src/ingest/services/ingest-loop.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import { DERIVED_SCHEMA_HASH } from "../../../src/ingest/tables/meta.ts";
import {
  firstNightFolder,
  folderImport,
  syntheticFolder,
  type FolderImport,
} from "../../support/cpap-folder.ts";

const lockTimeout = Temporal.Duration.from({ seconds: 5 });

// A poll or a rebuild does real database work, which can outlast vi.waitFor's default of 1 second
// on a busy CI runner.
const SLOW_RUNNER = { timeout: 10_000 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Pairs a synthetic folder's import with the write pool. */
type Startup = { folder: FolderImport; write: pg.Pool };

/**
 * Drops the derived schemas. Returns the write pool and the import of a synthetic folder with
 * `nights` nights.
 */
async function startup(databaseUrl: string, nights: number): Promise<Startup> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists card cascade; drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade",
    );
  });

  const folder = await folderImport(syntheticFolder(nights));
  const db = testDb(databaseUrl, { connectionTimeoutMillis: 0 });
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return { folder, write: db.write.pool };
}

async function sql<T extends pg.QueryResultRow>(
  databaseUrl: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return await withClient(
    databaseUrl,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

const metaVersions = async (databaseUrl: string): Promise<unknown[]> =>
  (
    await sql<{ derived_version: number }>(databaseUrl, "select derived_version from derived.meta")
  ).map(({ derived_version }) => derived_version);

test("rebuilds an empty derived, writes meta, and then reports ready", async ({ databaseUrl }) => {
  const { folder, write } = await startup(databaseUrl, 1);
  await new IngestModule(folder.core, write, folder.startThreads).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });
  await sql(databaseUrl, "truncate derived.meta");

  const ingest = new IngestModule(folder.core, write, folder.startThreads, lockTimeout).loop;
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });

  expect(ingest.getStatus()).toEqual({ kind: "rebuilding" });
  expect(ingest.isQueryable()).toBe(false);

  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.getStatus()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);

  expect(ingest.isQueryable()).toBe(true);
  expect(await metaVersions(databaseUrl)).toEqual([DERIVED_VERSION]);
});

test("serves the old tables while it rebuilds a version with the same schema", async ({
  databaseUrl,
}) => {
  const { folder, write } = await startup(databaseUrl, 1);
  await new IngestModule(folder.core, write, folder.startThreads).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });
  await sql(databaseUrl, "update derived.meta set derived_version = $1", [DERIVED_VERSION - 1]);

  // Holds the lock, so the rebuild waits while the test checks isQueryable().
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const holding = withAdvisoryLock(write, { kind: "try" }, async () => {
    held.resolve(undefined);
    await released.promise;
  });
  await held.promise;

  const ingest = new IngestModule(folder.core, write, folder.startThreads, lockTimeout).loop;
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.isQueryable()).toBe(true);
  }, SLOW_RUNNER);

  expect(ingest.getStatus()).toEqual({ kind: "rebuilding" });

  released.resolve(undefined);
  await holding;
  await vi.waitFor(() => {
    expect(ingest.getStatus()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);

  expect(await metaVersions(databaseUrl)).toEqual([DERIVED_VERSION]);
});

test("stays blocked on nights_dropped until another rebuild with allowDroppedNights swaps in new tables", async ({
  databaseUrl,
}) => {
  const { folder, write } = await startup(databaseUrl, 2);
  await new IngestModule(folder.core, write, folder.startThreads).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });
  await sql(databaseUrl, "update derived.meta set derived_version = $1", [DERIVED_VERSION - 1]);
  await rm(join(folder.core.config.cpapDataPath, "DATALOG", await firstNightFolder(databaseUrl)), {
    recursive: true,
  });

  const ingest = new IngestModule(folder.core, write, folder.startThreads, lockTimeout).loop;
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.getStatus()).toEqual({ kind: "blocked", reason: "nights_dropped" });
  }, SLOW_RUNNER);

  await new IngestModule(folder.core, write, folder.startThreads).rebuilder.run({
    allowDroppedNights: true,
    lockTimeout,
  });
  // After a failed startup pass, the loop waits 2 minutes, then checks again whether to rebuild.
  await vi.advanceTimersByTimeAsync(110_000);
  expect(ingest.getStatus()).toEqual({ kind: "blocked", reason: "nights_dropped" });
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(() => {
    expect(ingest.getStatus()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);
});

test("rebuilds when a running poller finds derived.meta empty", async ({ databaseUrl }) => {
  const { folder, write } = await startup(databaseUrl, 1);
  await new IngestModule(folder.core, write, folder.startThreads).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });

  const ingest = new IngestModule(folder.core, write, folder.startThreads, lockTimeout).loop;
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.getStatus()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);

  // Each check advances one poll interval, because the poll that started during the wait above may
  // still be running.
  await sql(databaseUrl, "truncate derived.meta");
  await vi.waitFor(
    async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds"));

      expect(await metaVersions(databaseUrl)).toEqual([DERIVED_VERSION]);
      expect(ingest.getStatus()).toEqual({ kind: "ready" });
    },
    { timeout: 10_000 },
  );
});

test("getDerivedReasons returns derived_unreadable unless this image's queries can read the server's tables", async ({
  databaseUrl,
}) => {
  const unreadable = [{ kind: "derived_unreadable" }];
  const present = (version: number, hash: string): string =>
    `truncate derived.meta; insert into derived.meta (derived_version, schema_hash, built_at) values (${String(version)}, '${hash}', now())`;
  // Each step changes the state that the previous step left.
  const steps = [
    { state: "missing", change: "drop schema if exists derived cascade", expected: unreadable },
    { state: "empty", change: buildDerivedTables("derived"), expected: unreadable },
    {
      state: "the image's version with another hash",
      change: present(DERIVED_VERSION, "other"),
      expected: [],
    },
    {
      state: "another version with the image's hash",
      change: present(DERIVED_VERSION + 1, DERIVED_SCHEMA_HASH),
      expected: [],
    },
    {
      state: "another version with another hash",
      change: present(DERIVED_VERSION + 1, "other"),
      expected: unreadable,
    },
    {
      state: "a meta table that the query can't read",
      change: "alter table derived.meta rename column schema_hash to renamed",
      expected: unreadable,
    },
  ];

  await withClient(databaseUrl, async (client) => {
    for (const { state, change, expected } of steps) {
      await client.query(change);

      expect(await getDerivedReasons(client), state).toEqual(expected);
    }
  });
});
