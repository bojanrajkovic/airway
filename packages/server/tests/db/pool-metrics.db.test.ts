// This file can start an OpenTelemetry SDK because the db project isolates each test file.
import { test } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { expect } from "vitest";
import { testDb } from "../support/core.ts";

const { metricReader } = inMemoryTelemetry();

/** Collects the metrics and returns airway's connection metrics as `[metric, pool, state, value]`. */
async function connections(): Promise<unknown[][]> {
  const { resourceMetrics } = await metricReader.collect();

  return resourceMetrics.scopeMetrics
    .filter(({ scope }) => scope.name === "airway/db")
    .flatMap(({ metrics }) => metrics)
    .flatMap(({ descriptor, dataPoints }) =>
      dataPoints.map(({ attributes, value }) => [
        descriptor.name.replace("db.client.connection.", ""),
        attributes["db.client.connection.pool.name"],
        attributes["db.client.connection.state"],
        value,
      ]),
    );
}

test("reports each pool's own connections until the pools are disposed", async ({
  databaseUrl,
}) => {
  const db = testDb(databaseUrl);
  const { pool } = db.write;
  const [held, ...others] = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);

  for (const client of others) {
    client.release();
  }

  await db.getRunner("api").run([{ text: "select 1" }], new AbortController().signal);

  const open = await connections();
  held.release();
  await db[Symbol.asyncDispose]();

  expect(open).toEqual(
    expect.arrayContaining([
      ["count", "write", "idle", 2],
      ["count", "write", "used", 1],
      ["count", "api", "idle", 1],
      ["count", "api", "used", 0],
      ["count", "agent", "idle", 0],
      ["count", "agent", "used", 0],
      ["pending_requests", "write", undefined, 0],
      ["max", "write", undefined, 10],
      ["max", "api", undefined, 20],
      ["max", "agent", undefined, 10],
    ]),
  );
  expect(await connections()).toEqual([]);
});
