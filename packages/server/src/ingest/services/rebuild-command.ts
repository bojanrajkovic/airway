// Runs `airway rebuild`: rebuilds derived by hand and logs what the rebuild produced.
import { parseArgs } from "node:util";
import { Result } from "neverthrow";
import type { Logger } from "../../logger.ts";
import type { AppContext } from "../../runtime/context.ts";
import { countDerived } from "../tables/counts.ts";
import { rebuild } from "./rebuild.ts";

// shortcut: 5 minutes is long enough for a poll to finish, but a startup rebuild can hold the lock
// longer.
// Rerun the command when it fails with lock_unavailable.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

const USAGE = "usage: main.js rebuild [--allow-dropped-nights]";

/**
 * Rebuilds derived on the write pool and resolves to the process's exit code:
 *
 * - 0: the swap succeeded. The command logs the new tables' counts and how many nights failed to
 *   import. The next poll retries those nights.
 * - 1: the rebuild failed. The command logs the error, which for `nights_dropped` includes how many
 *   nights the rebuild would delete.
 * - 2: `argv` contains a flag other than `--allow-dropped-nights`.
 *
 * `lockTimeout` sets how long the command waits for airway's advisory lock. Tests shorten it.
 */
export async function runRebuildCommand(
  ctx: AppContext,
  argv: string[],
  { lockTimeout = LOCK_TIMEOUT }: { lockTimeout?: Temporal.Duration } = {},
): Promise<number> {
  const logger = ctx.logger.child({ module: "ingest.rebuild_command" });

  return await parseFlags(argv).match(
    async (allowDroppedNights) => await run(ctx, logger, { allowDroppedNights, lockTimeout }),
    (error) => {
      logger.error({ err: error, usage: USAGE }, "invalid arguments");

      return 2;
    },
  );
}

// parseArgs throws on a flag it doesn't know.
const parseFlags = Result.fromThrowable(
  (argv: string[]): boolean =>
    parseArgs({
      args: argv,
      options: { "allow-dropped-nights": { type: "boolean", default: false } },
      strict: true,
    }).values["allow-dropped-nights"],
  (error) => error,
);

async function run(
  ctx: AppContext,
  logger: Logger,
  options: { allowDroppedNights: boolean; lockTimeout: Temporal.Duration },
): Promise<number> {
  const { pool } = ctx.db.write;

  return await rebuild(ctx, pool, options).match(
    async ({ failed }) =>
      await countDerived(pool, "derived").match(
        (counts) => {
          logger.info({ failedNights: failed.length, counts }, "rebuild counts");

          return 0;
        },
        (error) => {
          // The swap committed, so the rebuild succeeded even though the count query failed.
          logger.warn({ error }, "rebuild succeeded, but counting the tables failed");

          return 0;
        },
      ),
    (error) => {
      logger.error({ error }, "rebuild failed");

      return 1;
    },
  );
}
