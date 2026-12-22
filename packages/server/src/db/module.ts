import { setTimeout as sleep } from "node:timers/promises";
import { context } from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";
import { ResultAsync } from "neverthrow";
import type pg from "pg";
import type { CoreModule } from "../runtime/core.ts";
import { NotesMigrator } from "./migrate.ts";
import type { Queryable } from "./query.ts";
import { createPools, type Pools, type WriteDatabase } from "./pools.ts";
import { QueryRunner, type QueryPool } from "./run.ts";

// Kubernetes probes /readyz every few seconds, so the check treats a database that takes longer
// than this to respond as unreachable.
const DATABASE_TIMEOUT_MS = 2_000;

/** The reason that /readyz reports when the database doesn't answer. */
export type DatabaseNotReady = { kind: "database_unreachable" };

/**
 * Queries a server and returns the reasons that the server isn't ready. A check returns its own
 * failures as reasons. If it rejects, `DbModule.notReady` returns `database_unreachable`.
 */
export type ServerCheck<R> = (server: Queryable) => R[] | Promise<R[]>;

// Runs `select 1` on a connection from `api`, then calls `check` with that connection and resolves to
// the reasons that `check` returns. Resolves to `database_unreachable` when `select 1` fails, or when
// the two steps take longer than 2 seconds in total.
async function databaseReasons<R>(
  api: pg.Pool,
  check: ServerCheck<R>,
): Promise<(DatabaseNotReady | R)[]> {
  return await ResultAsync.fromPromise(
    Promise.race([
      // The HTTP instrumentation skips probe requests, so without suppression each query would start
      // a root span on every probe.
      context.with(suppressTracing(context.active()), async () => {
        // One connection runs every query, so the check waits for the pool once and its queries all
        // reach the same server.
        const client = await api.connect();

        try {
          await client.query("select 1");

          return await check(client);
        } finally {
          client.release();
        }
      }),
      sleep(DATABASE_TIMEOUT_MS, undefined, { ref: false }).then(() => {
        throw new Error("the database didn't answer in time");
      }),
    ]),
    () => undefined,
  ).match(
    (reasons): (DatabaseNotReady | R)[] => reasons,
    (): (DatabaseNotReady | R)[] => [{ kind: "database_unreachable" }],
  );
}

/**
 * Builds the database pools, a `QueryRunner` for each read pool, and the notes migrator. A pool
 * connects on its first query. The migrator runs only after a caller calls its `start()`, and the
 * rebuild command never calls `start()`. Disposing the module closes the pools.
 *
 * `lockTimeout` sets how long a migration run waits for the advisory lock. Tests shorten it.
 */
export class DbModule implements AsyncDisposable {
  readonly write: WriteDatabase;
  readonly migrator: NotesMigrator;
  private readonly pools: Pools;
  private readonly runners: Record<QueryPool, QueryRunner>;

  constructor(
    core: Pick<CoreModule, "config" | "logger">,
    options: {
      migrationsFolder: string;
      connectionTimeoutMillis?: number;
      lockTimeout?: Temporal.Duration;
    },
  ) {
    this.pools = createPools(core.config, core.logger, options);

    const { write, api, agent } = this.pools;

    this.write = write;
    this.migrator = new NotesMigrator(
      write.pool,
      options.migrationsFolder,
      core.logger,
      options.lockTimeout,
    );
    this.runners = {
      api: new QueryRunner(api, "api", core.logger),
      agent: new QueryRunner(agent, "agent", core.logger),
    };
  }

  /** Returns the runner for `pool`. The web app reads from `api`, and agents read from `agent`. */
  runner(pool: QueryPool): QueryRunner {
    return this.runners[pool];
  }

  /**
   * Returns the reasons that `check` returns for the server that the `api` pool connects to. Returns
   * `database_unreachable` instead when that server doesn't respond within 2 seconds.
   */
  async notReady<R>(check: ServerCheck<R>): Promise<(DatabaseNotReady | R)[]> {
    return await databaseReasons(this.pools.api, check);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.pools[Symbol.asyncDispose]();
  }
}
