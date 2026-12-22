import { setTimeout as sleep } from "node:timers/promises";
import { context } from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";
import { ResultAsync } from "neverthrow";
import type pg from "pg";
import type { CoreModule } from "../runtime/core.ts";
import { NotesMigrator } from "./migrate.ts";
import { createPools, type Pools, type WriteDatabase } from "./pools.ts";
import { QueryRunner, type QueryPool } from "./run.ts";

// Kubernetes probes /readyz every few seconds, so the check treats a database that takes longer
// than this to respond as unreachable.
const DATABASE_TIMEOUT_MS = 2_000;

/** The reason that /readyz reports when the database doesn't answer. */
export type DatabaseNotReady = { kind: "database_unreachable" };

/**
 * Runs `select 1` on `api`. Resolves to `database_unreachable` when the query fails or takes longer
 * than 2 seconds, and to an empty list otherwise.
 */
export async function databaseReasons(api: pg.Pool): Promise<DatabaseNotReady[]> {
  return await ResultAsync.fromPromise(
    Promise.race([
      // The HTTP instrumentation skips probe requests, so without suppression this query would start
      // a root span on every probe.
      context.with(suppressTracing(context.active()), async () => await api.query("select 1")),
      sleep(DATABASE_TIMEOUT_MS, undefined, { ref: false }).then(() => {
        throw new Error("the database didn't answer in time");
      }),
    ]),
    () => undefined,
  ).match(
    (): DatabaseNotReady[] => [],
    (): DatabaseNotReady[] => [{ kind: "database_unreachable" }],
  );
}

/**
 * Builds the database pools, a `QueryRunner` for each read pool, and the notes migrator. A pool
 * connects on its first query. The migrator runs only after a caller calls its `start()`, and the
 * rebuild command never calls `start()`. Disposing the module closes the pools.
 */
export class DbModule implements AsyncDisposable {
  readonly write: WriteDatabase;
  readonly migrator: NotesMigrator;
  private readonly pools: Pools;
  private readonly runners: Record<QueryPool, QueryRunner>;

  constructor(
    core: Pick<CoreModule, "config" | "logger">,
    options: { migrationsFolder: string; connectionTimeoutMillis?: number },
  ) {
    this.pools = createPools(core.config, core.logger, options);

    const { write, api, agent } = this.pools;

    this.write = write;
    this.migrator = new NotesMigrator(write.pool, options.migrationsFolder, core.logger);
    this.runners = {
      api: new QueryRunner(api, "api", core.logger, write.pool),
      agent: new QueryRunner(agent, "agent", core.logger, write.pool),
    };
  }

  /** Returns the runner for `pool`. The web app reads from `api`, and agents read from `agent`. */
  runner(pool: QueryPool): QueryRunner {
    return this.runners[pool];
  }

  /** Returns `database_unreachable` when `select 1` on the `api` pool fails or times out. */
  async notReady(): Promise<DatabaseNotReady[]> {
    return await databaseReasons(this.pools.api);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.pools[Symbol.asyncDispose]();
  }
}
