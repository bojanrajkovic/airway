import pg from "pg";
import { expect, onTestFinished, test } from "vitest";
import { databaseReasons } from "../../src/db/module.ts";

test("databaseReasons returns database_unreachable when the pool can't connect", async () => {
  // Nothing listens on port 1, so the connection is refused at once.
  const pool = new pg.Pool({ connectionString: "postgres://airway@127.0.0.1:1/airway" });
  onTestFinished(async () => {
    await pool.end();
  });

  expect(await databaseReasons(pool)).toEqual([{ kind: "database_unreachable" }]);
});
