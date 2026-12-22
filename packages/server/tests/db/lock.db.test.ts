import pg from "pg";
import { expect, onTestFinished, vi } from "vitest";
import { test } from "@airway/testing/postgres";
import { withAdvisoryLock, type LockUnavailable } from "../../src/db/lock.ts";

function poolFor(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  onTestFinished(async () => {
    await pool.end();
  });

  return pool;
}

/** Requests the lock in try mode from a second session. Resolves to "ok" when that session takes the lock. */
async function tryFromAnotherSession(pool: pg.Pool): Promise<"ok" | LockUnavailable> {
  return await withAdvisoryLock(pool, { kind: "try" }, async () => await Promise.resolve("ok"));
}

test("returns lock_unavailable to a try-mode call while another session holds the lock", async ({
  databaseUrl,
}) => {
  const pool = poolFor(databaseUrl);

  const inside = await withAdvisoryLock(
    pool,
    { kind: "try" },
    async () => await tryFromAnotherSession(pool),
  );

  expect(inside).toEqual({ kind: "lock_unavailable" });
  expect(await tryFromAnotherSession(pool)).toBe("ok");
});

test("returns lock_unavailable to a wait-mode call after its timeout", async ({ databaseUrl }) => {
  const pool = poolFor(databaseUrl);
  const timeout = Temporal.Duration.from({ milliseconds: 100 });
  const fn = vi.fn<() => Promise<void>>();

  const inside = await withAdvisoryLock(
    pool,
    { kind: "try" },
    async () => await withAdvisoryLock(pool, { kind: "wait", timeout }, fn),
  );

  expect(inside).toEqual({ kind: "lock_unavailable" });
  expect(fn).not.toHaveBeenCalled();
});

test("rethrows Postgres's error and closes the connection when a lock query fails", async ({
  databaseUrl,
}) => {
  const pool = poolFor(databaseUrl);
  // Postgres cancels this pool's lock query after 100 ms, long before the lock wait times out.
  const impatient = new pg.Pool({ connectionString: databaseUrl, statement_timeout: 100 });
  onTestFinished(async () => {
    await impatient.end();
  });
  const timeout = Temporal.Duration.from({ seconds: 30 });

  await withAdvisoryLock(pool, { kind: "try" }, async () => {
    await expect(
      withAdvisoryLock(impatient, { kind: "wait", timeout }, vi.fn<() => Promise<void>>()),
    ).rejects.toMatchObject({ code: "57014" });
  });

  expect(impatient.totalCount).toBe(0);
});

test("resets lock_timeout before a wait-mode client returns to the pool", async ({
  databaseUrl,
}) => {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  onTestFinished(async () => {
    await pool.end();
  });
  const timeout = Temporal.Duration.from({ seconds: 5 });

  expect(
    await withAdvisoryLock(
      pool,
      { kind: "wait", timeout },
      async () => await Promise.resolve("ok"),
    ),
  ).toBe("ok");
  const { rows } = await pool.query<{ lock_timeout: string }>("show lock_timeout");

  expect(rows[0]?.lock_timeout).toBe("0");
});

test("releases the lock when fn throws", async ({ databaseUrl }) => {
  const pool = poolFor(databaseUrl);

  await expect(
    withAdvisoryLock(pool, { kind: "try" }, () => {
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");

  expect(await tryFromAnotherSession(pool)).toBe("ok");
});
