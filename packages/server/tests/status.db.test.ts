import { test, withClient } from "@airway/testing/postgres";
import { pino } from "pino";
import { expect, onTestFinished } from "vitest";
import type { Logger } from "../src/logger.ts";
import type { StatusService } from "../src/status.ts";
import { testCore, testDb, testServices } from "./support/core.ts";

const never = (): AbortSignal => new AbortController().signal;

/**
 * Runs `sql`, and returns the web channel's `StatusService` on the same database. The database
 * module logs to `logger`, which defaults to a silent logger.
 */
async function statusOn(databaseUrl: string, sql: string, logger?: Logger): Promise<StatusService> {
  await withClient(databaseUrl, async (client) => {
    await client.query(sql);
  });
  const db = testDb(databaseUrl, logger === undefined ? {} : { logger });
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
] as const)(
  "reports that nothing has been imported, and logs at info, when %s",
  async ([, sql], { databaseUrl }) => {
    const lines: unknown[] = [];
    const logger = pino({ level: "info" }, { write: (line) => lines.push(JSON.parse(line)) });
    const status = await statusOn(databaseUrl, sql, logger);

    expect(await status.read(never())).toMatchObject({
      kind: "ran",
      result: { deviceModel: null, nights: null, derivedVersion: null },
    });
    expect(await status.readForAgent(never())).toMatchObject({ device: { kind: "not_imported" } });
    expect(lines).toMatchObject([{ level: 30 }, { level: 30 }]);
  },
);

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
