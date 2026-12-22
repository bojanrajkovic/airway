import { test, withClient } from "@airway/testing/postgres";
import { expect, onTestFinished } from "vitest";
import type { StatusService } from "../src/status.ts";
import { testCore, testDb, testServices } from "./support/core.ts";

const never = (): AbortSignal => new AbortController().signal;

/** Runs `sql`, and returns the web channel's `StatusService` on the same database. */
async function statusOn(databaseUrl: string, sql: string): Promise<StatusService> {
  await withClient(databaseUrl, async (client) => {
    await client.query(sql);
  });
  const db = testDb(databaseUrl);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return testServices(testCore(), db).web.status;
}

test.for([
  ["the derived schema is missing", "drop schema if exists derived cascade"],
  [
    "the derived tables are missing",
    "drop schema if exists derived cascade; create schema derived",
  ],
] as const)("reports that nothing has been imported when %s", async ([, sql], { databaseUrl }) => {
  const status = await statusOn(databaseUrl, sql);

  expect(await status.read(never())).toMatchObject({
    kind: "ran",
    result: { deviceModel: null, nights: null, derivedVersion: null },
  });
  expect(await status.readForAgent(never())).toMatchObject({ device: { kind: "not_imported" } });
});

test("reports a failed read when Postgres runs out of disk space", async ({ databaseUrl }) => {
  // The view raises the error that Postgres raises when it can't write a temporary file.
  const status = await statusOn(
    databaseUrl,
    `drop schema if exists derived cascade;
     create schema derived;
     create table derived.device (model text);
     create table derived.nights (night date);
     create function derived.disk_full() returns int language plpgsql as
       $$ begin raise exception 'No space left on device' using errcode = '53100'; end $$;
     create view derived.meta as select derived.disk_full() as derived_version;`,
  );

  expect(await status.read(never())).toEqual({
    kind: "sql_error",
    code: "53100",
    message: "No space left on device",
  });
  expect(await status.readForAgent(never())).toMatchObject({ device: { kind: "read_failed" } });
});
