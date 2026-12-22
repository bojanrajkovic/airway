import pg from "pg";
import { expect, onTestFinished, test } from "vitest";
import { discardNext } from "../../../src/ingest/tables/meta.ts";
import { capturingLogger } from "../../support/cpap-folder.ts";

test("discardNext logs a warning with the error when the drop fails", async () => {
  // Port 1 is closed, so the OS refuses the connection immediately.
  const pool = new pg.Pool({ connectionString: "postgres://airway@127.0.0.1:1/airway" });
  onTestFinished(async () => {
    await pool.end();
  });
  const { logger, lines } = capturingLogger();

  expect((await discardNext(pool, logger)).isOk()).toBe(true);
  expect(lines).toEqual([
    expect.objectContaining({ level: "warn", msg: "derived_next not dropped" }),
  ]);
  expect(lines[0]).toHaveProperty("error.kind", "query_failed");
});
