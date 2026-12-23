import { expect, onTestFinished } from "vitest";
import { test } from "@airway/testing/postgres";
import { testDb } from "../support/core.ts";

test("getNotReadyReasons returns database_unreachable when the check takes longer than 2 seconds", async ({
  databaseUrl,
}) => {
  const db = testDb(databaseUrl);
  const slow = Promise.withResolvers<never[]>();
  onTestFinished(async () => {
    // Closing the pools waits for the check's connection.
    slow.resolve([]);
    await db[Symbol.asyncDispose]();
  });

  expect(await db.getNotReadyReasons(async () => await slow.promise)).toEqual([
    { kind: "database_unreachable" },
  ]);
});
