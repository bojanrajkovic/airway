import { rm } from "node:fs/promises";
import { join } from "node:path";
import { okAsync, ResultAsync } from "neverthrow";
import { pino } from "pino";
import { expect, onTestFinished } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { withAdvisoryLock } from "../../../src/db/lock.ts";
import { createPools } from "../../../src/db/pools.ts";
import type { AppContext } from "../../../src/runtime/context.ts";
import {
  capturingLogger,
  firstNightFolder,
  importContext,
  syntheticFolder,
} from "../../support/cpap-folder.ts";
import { testIngest } from "../../support/ingest.ts";

const lockTimeout = Temporal.Duration.from({ seconds: 1 });

/** Runs the rebuild command that `IngestModule` builds from `ctx` on its write pool. */
const runRebuildCommand = async (
  ctx: AppContext,
  argv: string[],
  options: { lockTimeout: Temporal.Duration },
): Promise<number> => await testIngest(ctx, ctx.db.write.pool).rebuildCommand.run(argv, options);

/** Pairs a command's context with the log lines that its logger writes. */
type CommandContext = { ctx: AppContext; lines: Record<string, unknown>[] };

/** Drops the derived schemas and returns a context for a 2-night synthetic folder. */
async function commandContext(databaseUrl: string): Promise<CommandContext> {
  await withClient(databaseUrl, async (client) => {
    await client.query(
      "drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade",
    );
  });

  const { logger, lines } = capturingLogger();
  const base = await importContext(syntheticFolder(2));
  const db = createPools({ databaseUrl }, pino({ level: "silent" }));
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return { ctx: { ...base, logger, db }, lines };
}

const line = (lines: Record<string, unknown>[], msg: string): Record<string, unknown> | undefined =>
  lines.find((entry) => entry["msg"] === msg);

test("returns 0 and logs the counts after a rebuild", async ({ databaseUrl }) => {
  const { ctx, lines } = await commandContext(databaseUrl);

  expect(await runRebuildCommand(ctx, [], { lockTimeout })).toBe(0);
  expect(line(lines, "rebuild counts")).toMatchObject({ failedNights: 0, counts: { nights: 2 } });
});

test("returns 1 and logs how many nights would be dropped when a night's folder is missing, then 0 with --allow-dropped-nights", async ({
  databaseUrl,
}) => {
  const { ctx, lines } = await commandContext(databaseUrl);
  expect(await runRebuildCommand(ctx, [], { lockTimeout })).toBe(0);
  await rm(join(ctx.config.cpapDataPath, "DATALOG", await firstNightFolder(databaseUrl)), {
    recursive: true,
  });

  expect(await runRebuildCommand(ctx, [], { lockTimeout })).toBe(1);
  expect(line(lines, "rebuild failed")?.["error"]).toEqual({ kind: "nights_dropped", count: 1 });

  expect(await runRebuildCommand(ctx, ["--allow-dropped-nights"], { lockTimeout })).toBe(0);
});

test("returns 1 when another session holds the lock past the timeout", async ({ databaseUrl }) => {
  const { ctx, lines } = await commandContext(databaseUrl);
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const holding = withAdvisoryLock(ctx.db.write.pool, { kind: "try" }, () => {
    held.resolve(undefined);

    return ResultAsync.fromSafePromise(released.promise).andThen(() => okAsync(undefined));
  });
  await held.promise;

  const code = await runRebuildCommand(ctx, [], { lockTimeout }).finally(() => {
    released.resolve(undefined);
  });
  await holding;

  expect(code).toBe(1);
  expect(line(lines, "rebuild failed")?.["error"]).toEqual({ kind: "lock_unavailable" });
});
