import { expect, onTestFinished, test } from "vitest";
import { testDb } from "../support/core.ts";

test("notReady returns database_unreachable when the pool can't connect", async () => {
  // Port 1 is closed, so the OS refuses the connection immediately.
  const db = testDb("postgres://airway@127.0.0.1:1/airway");
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  expect(await db.notReady(() => [])).toEqual([{ kind: "database_unreachable" }]);
});
