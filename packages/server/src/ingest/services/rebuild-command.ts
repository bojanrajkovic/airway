// Runs `main.js rebuild`: rebuilds derived by hand and logs what the rebuild produced.
import { parseArgs } from "node:util";
import { Result } from "neverthrow";
import type pg from "pg";
import type { Logger } from "../../logger.ts";
import { countDerived } from "../tables/counts.ts";
import type { Rebuilder } from "./rebuild.ts";

// shortcut: 5 minutes is long enough for a poll to finish, but a startup rebuild can hold the lock
// longer.
// Rerun the command when it fails with lock_unavailable.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

const USAGE = "usage: main.js rebuild [--allow-dropped-nights]";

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

/**
 * Runs `main.js rebuild`. After the rebuild, it counts the new tables on `write`, the same pool that
 * the rebuilder uses.
 */
export class RebuildCommand {
  private readonly log: Logger;

  constructor(
    logger: Logger,
    private readonly write: pg.Pool,
    private readonly rebuilder: Pick<Rebuilder, "run">,
  ) {
    this.log = logger.child({ module: "RebuildCommand" });
  }

  /**
   * Rebuilds derived and resolves to the process's exit code:
   *
   * - 0: the swap succeeded. The command logs the new tables' counts and how many nights failed to
   *   import. The next poll retries those nights.
   * - 1: the rebuild failed. The command logs the error, which for `nights_dropped` includes how many
   *   nights the rebuild would delete.
   * - 2: `argv` contains a flag other than `--allow-dropped-nights`.
   *
   * `lockTimeout` sets how long the command waits for airway's advisory lock. Tests shorten it.
   */
  async run(
    argv: string[],
    { lockTimeout = LOCK_TIMEOUT }: { lockTimeout?: Temporal.Duration } = {},
  ): Promise<number> {
    return await parseFlags(argv).match(
      async (allowDroppedNights) => await this.rebuild({ allowDroppedNights, lockTimeout }),
      (error) => {
        this.log.error({ err: error, usage: USAGE }, "invalid arguments");

        return 2;
      },
    );
  }

  private async rebuild(options: {
    allowDroppedNights: boolean;
    lockTimeout: Temporal.Duration;
  }): Promise<number> {
    return await this.rebuilder.run(options).match(
      async ({ failed }) => {
        try {
          const counts = await countDerived(this.write, "derived");
          this.log.info({ failedNights: failed.length, counts }, "rebuild counts");
        } catch (error) {
          // The swap committed, so the rebuild succeeded even though the count query failed.
          this.log.warn({ err: error }, "rebuild succeeded, but counting the tables failed");
        }

        return 0;
      },
      (error) => {
        this.log.error("cause" in error ? { err: error.cause } : { error }, "rebuild failed");

        return 1;
      },
    );
  }
}
