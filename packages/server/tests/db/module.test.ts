import pg from "pg";
import { expect, onTestFinished, test } from "vitest";
import { databaseReasons } from "../../src/db/module.ts";

test("databaseReasons returns database_unreachable when the pool can't connect", async () => {
  // Port 1 is closed, so the OS refuses the connection immediately.
  const pool = new pg.Pool({ connectionString: "postgres://airway@127.0.0.1:1/airway" });
  onTestFinished(async () => {
    await pool.end();
  });

  expect(await databaseReasons(pool, () => [])).toEqual([{ kind: "database_unreachable" }]);
});
