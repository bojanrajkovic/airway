// Takes the advisory lock that keeps polls, rebuilds, and notes migrations from running at the
// same time.
import type pg from "pg";

// The key's bytes spell "airw" in ASCII. One key covers every caller, so any two of them exclude each other.
const LOCK_KEY = 0x6169_7277;

type LockMode = { kind: "try" } | { kind: "wait"; timeout: Temporal.Duration };

/** Reports that another session holds the lock. */
export type LockUnavailable = { kind: "lock_unavailable" };

// Postgres reports a wait that hit lock_timeout with SQLSTATE 55P03.
const isLockTimeout = (cause: unknown): boolean =>
  cause instanceof Error && "code" in cause && cause.code === "55P03";

// Returns true when the session took the lock.
async function acquire(client: pg.PoolClient, mode: LockMode): Promise<boolean> {
  if (mode.kind === "try") {
    const { rows } = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_lock($1) as locked",
      [LOCK_KEY],
    );

    return rows[0]?.locked === true;
  }

  // `set local` ends with the transaction, so the client returns to the pool with its default
  // lock_timeout. The session-level lock outlasts the commit.
  await client.query("begin");

  try {
    await client.query(`set local lock_timeout = ${mode.timeout.total("milliseconds").toFixed(0)}`);
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query("commit");

    return true;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);

    if (isLockTimeout(error)) {
      return false;
    }

    throw error;
  }
}

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

// Unlocks and returns the client to the pool. When the unlock fails, release destroys the
// connection, so Postgres frees the lock when the session ends.
async function release(client: pg.PoolClient): Promise<void> {
  try {
    await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]);
    client.release();
  } catch (error) {
    client.release(toError(error));
  }
}

/**
 * Takes airway's advisory lock on a client from `pool`, runs `fn` with that client, and releases
 * the lock when `fn` returns or throws.
 *
 * - `{ kind: "try" }` returns `lock_unavailable` at once when another session holds the lock.
 * - `{ kind: "wait", timeout }` waits up to `timeout`, then returns `lock_unavailable`.
 *
 * Throws Postgres's error when a lock query fails for a reason other than that timeout.
 */
export async function withAdvisoryLock<T>(
  pool: pg.Pool,
  mode: LockMode,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T | LockUnavailable> {
  const client = await pool.connect();
  let held: boolean;
  try {
    held = await acquire(client, mode);
  } catch (error) {
    // A failed lock query may have broken the connection, so the pool drops it.
    client.release(toError(error));

    throw error;
  }

  if (!held) {
    client.release();

    return { kind: "lock_unavailable" };
  }

  try {
    return await fn(client);
  } finally {
    await release(client);
  }
}
