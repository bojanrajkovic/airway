// Runs `main.js rebuild`: rebuilds derived by hand and logs what the rebuild produced.
import { parseArgs } from "node:util";
import type pg from "pg";
import type { Logger } from "../../logger.ts";
import { countDerived } from "../tables/counts.ts";
import type { Rebuilder } from "./rebuild.ts";

// shortcut: 5 minutes is long enough for a poll to finish, but a startup rebuild can hold the lock
// longer.
// Rerun the command when it fails with lock_unavailable.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

const USAGE = "usage: main.js rebuild [--allow-dropped-nights]";

// Returns the value of `--allow-dropped-nights`. Throws on any other flag.
const parseFlags = (argv: string[]): boolean =>
  parseArgs({
    args: argv,
    options: { "allow-dropped-nights": { type: "boolean", default: false } },
    strict: true,
  }).values["allow-dropped-nights"];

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
   * - 1: the rebuild failed. The command logs the error. For `nights_dropped`, it includes how many
   *   nights the rebuild would delete. For `rebuild_stopped`, it includes the number of nights that
   *   no writer took and whether the rebuild lost the advisory lock.
   * - 2: `argv` contains a flag other than `--allow-dropped-nights`.
   *
   * `lockTimeout` sets how long the command waits for airway's advisory lock. Tests shorten it.
   */
  async run(
    argv: string[],
    { lockTimeout = LOCK_TIMEOUT }: { lockTimeout?: Temporal.Duration } = {},
  ): Promise<number> {
    let allowDroppedNights: boolean;
    try {
      allowDroppedNights = parseFlags(argv);
    } catch (error) {
      this.log.error({ err: error, usage: USAGE }, "invalid arguments");

      return 2;
    }

    let failedNights: number;
    try {
      const { failed } = await this.rebuilder.run({ allowDroppedNights, lockTimeout });
      failedNights = failed.length;
    } catch (error) {
      this.log.error({ err: error }, "rebuild failed");

      return 1;
    }

    try {
      const counts = await countDerived(this.write, "derived");
      this.log.info({ failedNights, counts }, "rebuild counts");
    } catch (error) {
      // The swap committed, so the rebuild succeeded even though the count query failed.
      this.log.warn({ err: error }, "rebuild succeeded, but counting the tables failed");
    }

    return 0;
  }
}
