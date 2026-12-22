import { rm } from "node:fs/promises";
import { join } from "node:path";
import { okAsync, ResultAsync } from "neverthrow";
import type pg from "pg";
import { poolsForFakeTimers } from "../../support/core.ts";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { test, withClient } from "@airway/testing/postgres";
import { withAdvisoryLock } from "../../../src/db/lock.ts";
import { POLL_INTERVAL } from "../../../src/ingest/services/poller.ts";
import { RETRY } from "../../../src/ingest/services/ingest-loop.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import {
  firstNightFolder,
  folderImport,
  syntheticFolder,
  type FolderImport,
} from "../../support/cpap-folder.ts";
import { testIngestLoop } from "../../support/ingest.ts";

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
      "drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade",
    );
  });

  const folder = await folderImport(syntheticFolder(nights));
  const db = poolsForFakeTimers(databaseUrl);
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
  await new IngestModule(folder.core, write, folder.nightPool).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });
  await sql(databaseUrl, "truncate derived.meta");

  const ingest = testIngestLoop(folder, write, lockTimeout);
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });

  expect(ingest.status()).toEqual({ kind: "rebuilding" });
  expect(ingest.queryable()).toBe(false);

  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.status()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);

  expect(ingest.queryable()).toBe(true);
  expect(await metaVersions(databaseUrl)).toEqual([DERIVED_VERSION]);
});

test("serves the old tables while it rebuilds a version with the same schema", async ({
  databaseUrl,
}) => {
  const { folder, write } = await startup(databaseUrl, 1);
  await new IngestModule(folder.core, write, folder.nightPool).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });
  await sql(databaseUrl, "update derived.meta set derived_version = $1", [DERIVED_VERSION - 1]);

  // Holds the lock, so the rebuild waits while the test checks queryable().
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const holding = withAdvisoryLock(write, { kind: "try" }, () => {
    held.resolve(undefined);

    return ResultAsync.fromSafePromise(released.promise).andThen(() => okAsync(undefined));
  });
  await held.promise;

  const ingest = testIngestLoop(folder, write, lockTimeout);
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.queryable()).toBe(true);
  }, SLOW_RUNNER);

  expect(ingest.status()).toEqual({ kind: "rebuilding" });

  released.resolve(undefined);
  await holding;
  await vi.waitFor(() => {
    expect(ingest.status()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);

  expect(await metaVersions(databaseUrl)).toEqual([DERIVED_VERSION]);
});

test("stays blocked on nights_dropped until another rebuild with allowDroppedNights swaps in new tables", async ({
  databaseUrl,
}) => {
  const { folder, write } = await startup(databaseUrl, 2);
  await new IngestModule(folder.core, write, folder.nightPool).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });
  await sql(databaseUrl, "update derived.meta set derived_version = $1", [DERIVED_VERSION - 1]);
  await rm(join(folder.core.config.cpapDataPath, "DATALOG", await firstNightFolder(databaseUrl)), {
    recursive: true,
  });

  const ingest = testIngestLoop(folder, write, lockTimeout);
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.status()).toEqual({ kind: "blocked", reason: "nights_dropped" });
  }, SLOW_RUNNER);

  await new IngestModule(folder.core, write, folder.nightPool).rebuilder.run({
    allowDroppedNights: true,
    lockTimeout,
  });
  await vi.advanceTimersByTimeAsync(RETRY.total("milliseconds"));
  await vi.waitFor(() => {
    expect(ingest.status()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);
});

test("rebuilds when a running poller finds derived.meta empty", async ({ databaseUrl }) => {
  const { folder, write } = await startup(databaseUrl, 1);
  await new IngestModule(folder.core, write, folder.nightPool).rebuilder.run({
    allowDroppedNights: false,
    lockTimeout,
  });

  const ingest = testIngestLoop(folder, write, lockTimeout);
  ingest.start();
  onTestFinished(async () => {
    await ingest[Symbol.asyncDispose]();
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(() => {
    expect(ingest.status()).toEqual({ kind: "ready" });
  }, SLOW_RUNNER);

  // Empties meta the way a Postgres crash would. Each check advances one poll interval, because
  // the poll that started during the wait above may still be running.
  await sql(databaseUrl, "truncate derived.meta");
  await vi.waitFor(
    async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds"));

      expect(await metaVersions(databaseUrl)).toEqual([DERIVED_VERSION]);
      expect(ingest.status()).toEqual({ kind: "ready" });
    },
    { timeout: 10_000 },
  );
});
