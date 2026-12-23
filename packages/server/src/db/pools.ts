// Creates the server's Postgres connection pools. docs/server.md (Database pools) describes the
// pools and their settings.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Cell } from "@airway/contract/api/query";
import type { SqlKind } from "@airway/contract/api/sql";
import type { Config } from "../config.ts";
import type { Logger } from "../logger.ts";
import { reportPools } from "./pool-metrics.ts";
import { ConnectionFailed } from "./query.ts";

/**
 * Parses an int8 as a number. Throws on a value past 2^53, such as a corrupt counter, instead of
 * rounding it.
 */
function parseInt8(text: string): number {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new RangeError("int8 value is outside JavaScript's safe integer range");
  }

  return value;
}

/**
 * Maps a Postgres type OID to the kind of its values and airway's parser for their text. A parser
 * throws a `RangeError` for a value that its result type can't hold, such as `infinity`.
 */
const TYPES = new Map<number, { kind: SqlKind; parse: (text: string) => Cell }>([
  [16, { kind: "boolean", parse: (text) => text === "t" }], // bool
  [20, { kind: "number", parse: parseInt8 }], // int8
  [21, { kind: "number", parse: Number }], // int2
  [23, { kind: "number", parse: Number }], // int4
  [26, { kind: "number", parse: Number }], // oid
  [700, { kind: "number", parse: Number }], // float4
  [701, { kind: "number", parse: Number }], // float8
  // avg() and sum() of an integer column return numeric. Past 15 digits, Number rounds it.
  [1700, { kind: "number", parse: Number }], // numeric
  [1082, { kind: "date", parse: (text) => Temporal.PlainDate.from(text) }], // date
  [1083, { kind: "time", parse: (text) => Temporal.PlainTime.from(text) }], // time
  [1114, { kind: "datetime", parse: (text) => Temporal.PlainDateTime.from(text) }], // timestamp
  [1184, { kind: "timestamp", parse: (text) => Temporal.Instant.from(text) }], // timestamptz
]);

/**
 * Each pool's own config uses these parsers, and pg's default parser for any other type. Other pg
 * clients in the process, such as the test database fixture, read pg's global `types` and keep
 * pg's defaults.
 */
const types: pg.CustomTypesConfig = {
  // airway reads results as text, pg's default, so only text parsers are needed.
  getTypeParser: (oid: number) => {
    // pg-types types this as `any`; it is pg's own parser for the OID.
    const fallback: unknown = pg.types.getTypeParser(oid);

    return TYPES.get(oid)?.parse ?? fallback;
  },
};

/**
 * Parses each value into a `Cell`. A value of a type outside `TYPES`, such as json or an array,
 * stays as the text that Postgres sent. The pools' own parsers turn it into an object or an array.
 */
export const cellTypes: pg.CustomTypesConfig = {
  getTypeParser: (oid: number) => TYPES.get(oid)?.parse ?? ((text: string) => text),
};

/** Returns the kind of a result column from its type OID. A type outside `TYPES` is text. */
export const kindOf = (oid: number): SqlKind => TYPES.get(oid)?.kind ?? "text";

/**
 * Throws `ConnectionFailed` when the pool can't provide a connection. `pool.query` calls `connect`
 * with a callback and other callers await its promise, so `connect` wraps the error in both forms.
 */
class Pool extends pg.Pool {
  // The number of connections that callers hold. `totalCount - idleCount` also includes connections
  // that the pool is still opening, and those can fill the pool when the database is down.
  private held = 0;

  constructor(config: pg.PoolConfig) {
    super(config);
    this.on("acquire", () => {
      this.held += 1;
    });
    this.on("release", () => {
      this.held -= 1;
    });
  }

  override connect(): Promise<pg.PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<pg.PoolClient> | void {
    if (callback === undefined) {
      return super.connect().catch((cause: unknown) => {
        throw this.toConnectionFailed(cause);
      });
    }

    super.connect((error, client, done) => {
      callback(error === undefined ? undefined : this.toConnectionFailed(error), client, done);
    });
  }

  private toConnectionFailed(cause: unknown): ConnectionFailed {
    const busy = this.held >= this.options.max;

    return new ConnectionFailed(busy ? "no_free_connection" : "connect_failed", { cause });
  }
}

type ConnectCallback = Parameters<pg.Pool["connect"]>[0];

/** Holds the write pool and a Drizzle database that runs its statements on that pool. */
export type WriteDatabase = { pool: pg.Pool; db: NodePgDatabase };

export type Pools = AsyncDisposable & {
  /** Runs every write. Its statements have no timeout. */
  write: WriteDatabase;
  /** Runs the web API's queries. */
  api: pg.Pool;
  /** Runs agents' queries over MCP. */
  agent: pg.Pool;
};

/**
 * Creates airway's three pools. They connect lazily, on their first query, so creating them never
 * fails and a server with no database still answers /healthz.
 *
 * A connection attempt that takes longer than `connectionTimeoutMillis` fails. Pass 0 to turn the
 * timeout off.
 */
export function createPools(
  config: Pick<Config, "databaseUrl" | "readDatabaseUrl">,
  logger: Logger,
  { connectionTimeoutMillis = 5_000 }: { connectionTimeoutMillis?: number } = {},
): Pools {
  const log = logger.child({ module: "db" });

  function createPool(name: string, max: number, settings: pg.PoolConfig = {}): pg.Pool {
    const created = new Pool({
      connectionString: config.databaseUrl,
      max,
      types,
      // Shows which pool a connection belongs to in pg_stat_activity.
      application_name: `airway-${name}`,
      // Without a timeout, an attempt to an unreachable host holds a pool slot until TCP times out.
      connectionTimeoutMillis,
      // With pg's default of 10 seconds, most page loads would open new connections. Ingest polls
      // every 5 minutes, so with a 10-minute timeout, each poll can also reuse the previous poll's
      // connection.
      idleTimeoutMillis: 10 * 60_000,
      // Without keepalive probes, a query on an idle connection to a dead host waits until TCP times
      // out. The probes fail about 20 seconds after the host dies, and the pool drops the connection.
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      ...settings,
    });
    // pg emits this when an idle connection drops, and crashes the process if nothing listens. The
    // pool replaces the connection on its next query.
    created.on("error", (error) => {
      log.warn({ pool: name, err: error }, "idle connection failed");
    });
    // The pool listens for a connection's errors only while the connection is idle. pg crashes the
    // process when a checked-out connection drops and nothing listens. The statement that was
    // running fails with the same error, so its caller handles it.
    created.on("connect", (client) => {
      client.on("error", (error) => {
        log.debug({ pool: name, err: error }, "connection failed");
      });
    });

    return created;
  }

  // Query pools set search_path to derived, so Postgres finds unqualified tables such as `nights`
  // there. client_connection_check_interval makes Postgres check the connection every second while a
  // statement runs. Postgres ends the statement if airway has closed the connection.
  const createQueryConfig = (timeoutMs: number): pg.PoolConfig => ({
    connectionString: config.readDatabaseUrl,
    statement_timeout: timeoutMs,
    options: "-c search_path=derived -c client_connection_check_interval=1000",
  });
  // An import uses 5 connections: 1 for the advisory lock and 4 for night writes. A rebuild uses 9
  // while it builds indexes and computes percentiles. The remaining connections are for other
  // work, such as notes and short links.
  const write = createPool("write", 10);
  // One load of the trends page runs 5 queries at the same time.
  const api = createPool("api", 20, createQueryConfig(10_000));
  const agent = createPool("agent", 10, createQueryConfig(15_000));
  const stopReporting = reportPools({ write, api, agent });

  return {
    write: { pool: write, db: drizzle({ client: write }) },
    api,
    agent,
    async [Symbol.asyncDispose]() {
      stopReporting();
      await Promise.all([write.end(), api.end(), agent.end()]);
    },
  };
}
