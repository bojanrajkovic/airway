import { rm } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";
import { okAsync, ResultAsync } from "neverthrow";
import { pino } from "pino";
import { expect, onTestFinished } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { withAdvisoryLock } from "../../../src/db/lock.ts";
import { createPools } from "../../../src/db/pools.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import {
  capturingLogger,
  firstNightFolder,
  folderImport,
  syntheticFolder,
  type FolderImport,
} from "../../support/cpap-folder.ts";

const lockTimeout = Temporal.Duration.from({ seconds: 1 });

/** Builds an `IngestModule` from `folder` and the `write` pool, and runs its rebuild command. */
const runRebuildCommand = async (
  { core, nights }: FolderImport,
  write: pg.Pool,
  argv: string[],
  options: { lockTimeout: Temporal.Duration },
): Promise<number> => await new IngestModule(core, write, nights).rebuildCommand.run(argv, options);

/** Holds a synthetic folder's import, the write pool, and the lines that the core's logger writes. */
type Command = { folder: FolderImport; write: pg.Pool; lines: Record<string, unknown>[] };

/**
 * Drops the derived schemas and returns the import of a 2-night synthetic folder whose core logger
 * captures every line it writes.
 */
async function command(databaseUrl: string): Promise<Command> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade",
    );
  });

  const { logger, lines } = capturingLogger();
  const base = await folderImport(syntheticFolder(2));
  const db = createPools({ databaseUrl, readDatabaseUrl: databaseUrl }, pino({ level: "silent" }));
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return { folder: { ...base, core: { ...base.core, logger } }, write: db.write.pool, lines };
}

const line = (lines: Record<string, unknown>[], msg: string): Record<string, unknown> | undefined =>
  lines.find((entry) => entry["msg"] === msg);

test("returns 0 and logs the counts after a rebuild", async ({ databaseUrl }) => {
  const { folder, write, lines } = await command(databaseUrl);

  expect(await runRebuildCommand(folder, write, [], { lockTimeout })).toBe(0);
  expect(line(lines, "rebuild counts")).toMatchObject({ failedNights: 0, counts: { nights: 2 } });
});

test("returns 1 and logs how many nights would be dropped when a night's folder is missing, then 0 with --allow-dropped-nights", async ({
  databaseUrl,
}) => {
  const { folder, write, lines } = await command(databaseUrl);
  expect(await runRebuildCommand(folder, write, [], { lockTimeout })).toBe(0);
  await rm(join(folder.core.config.cpapDataPath, "DATALOG", await firstNightFolder(databaseUrl)), {
    recursive: true,
  });

  expect(await runRebuildCommand(folder, write, [], { lockTimeout })).toBe(1);
  expect(line(lines, "rebuild failed")?.["error"]).toEqual({ kind: "nights_dropped", count: 1 });

  expect(await runRebuildCommand(folder, write, ["--allow-dropped-nights"], { lockTimeout })).toBe(
    0,
  );
});

test("returns 1 when another session holds the lock past the timeout", async ({ databaseUrl }) => {
  const { folder, write, lines } = await command(databaseUrl);
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const holding = withAdvisoryLock(write, { kind: "try" }, () => {
    held.resolve(undefined);

    return ResultAsync.fromSafePromise(released.promise).andThen(() => okAsync(undefined));
  });
  await held.promise;

  const code = await runRebuildCommand(folder, write, [], { lockTimeout }).finally(() => {
    released.resolve(undefined);
  });
  await holding;

  expect(code).toBe(1);
  expect(line(lines, "rebuild failed")?.["error"]).toEqual({ kind: "lock_unavailable" });
});
