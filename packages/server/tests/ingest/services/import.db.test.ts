import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { expect, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { FileKind } from "@airway/contract/derived/values";
import { transformer } from "@airway/contract/transformer";
import { buildDerivedIndexes, buildDerivedKeys, buildDerivedTables } from "@airway/derived/ddl";
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { ReadFailed } from "../../../src/cpap-folder.ts";
import type {
  ImportSummary,
  ImportTarget,
  PollState,
} from "../../../src/ingest/services/import.ts";
import type { ImportedFile } from "../../../src/ingest/files/versions.ts";
import { toNightFailed } from "../../../src/ingest/night/night.ts";
import type { NightFiles } from "../../../src/ingest/night/segments.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import { testDb } from "../../support/core.ts";
import {
  beforeEachNight,
  folderImport,
  syntheticFolder,
  type FolderImport,
} from "../../support/cpap-folder.ts";

const { metricReader } = inMemoryTelemetry();

// The tests in this file share one database, so each test drops and recreates the `derived` schema.
const FRESH = `drop schema if exists card cascade; drop schema if exists derived cascade; ${buildDerivedTables("derived")} ${buildDerivedIndexes("derived")} ${buildDerivedKeys("derived")}`;

/** Returns a pool for the test's database that closes when the test finishes. */
function poolFor(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  onTestFinished(async () => {
    await pool.end();
  });

  return pool;
}

type DerivedTarget = Extract<ImportTarget, { schema: "derived" }>;

/**
 * Builds an `IngestModule` and runs one import pass into derived with its importer. By default,
 * `imported` and `state.seen` are empty, and `now` is 3 minutes before the core's clock, so every file
 * is ready at once. `target` can override all three.
 */
const importFolder = async (
  { core, startThreads }: FolderImport,
  target: Pick<DerivedTarget, "client" | "pool"> & Partial<DerivedTarget>,
): Promise<ImportSummary> =>
  await new IngestModule(core, target.pool, startThreads).importer.importFolder(
    {
      schema: "derived",
      imported: [],
      state: { seen: new Map(), percentilesDue: true },
      now: core.clock().subtract({ minutes: 3 }),
      ...target,
    },
    core.logger,
  );

const Version = z.object({
  path: z.string(),
  size: z.coerce.number(),
  sha256: z.string(),
  ctime: z.date().transform((date) => Temporal.Instant.fromEpochMilliseconds(date.getTime())),
});

async function importedVersions(client: pg.ClientBase): Promise<ImportedFile[]> {
  return z
    .array(Version)
    .parse((await client.query("select path, size, sha256, ctime from derived.files")).rows);
}

async function count(client: pg.ClientBase, table: string): Promise<number> {
  const { rows } = await client.query(`select count(*)::int as n from derived.${table}`);

  return z.object({ n: z.number() }).parse(rows[0]).n;
}

test("imports every night, the STR.edf tables, and the period percentiles", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(3));

  const { summary, nights, percentiles, usage } = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    const summary = await importFolder(folder, { client, pool: poolFor(databaseUrl) });

    return {
      summary,
      nights: await count(client, "nights"),
      percentiles: await count(client, "period_percentiles"),
      usage: await count(client, "daily_usage"),
    };
  });

  expect(summary).toEqual({ planned: 3, committed: 3, failed: [], nightsBeforeStr: 0 });
  expect(nights).toBe(3);
  expect(percentiles).toBeGreaterThan(0);
  expect(usage).toBeGreaterThan(0);
});

test("lists a night that fails in `failed` and commits the other nights", async ({
  databaseUrl,
}) => {
  const asked: Temporal.PlainDate[] = [];
  const folder = await folderImport(syntheticFolder(3), (night) => asked.push(night) === 2);

  const { summary, imported } = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    const summary = await importFolder(folder, { client, pool: poolFor(databaseUrl) });
    const { rows } = await client.query(
      "select count(*)::int as n from derived.files where night = $1",
      [asked[1]?.toString()],
    );

    return { summary, imported: z.object({ n: z.number() }).parse(rows[0]).n };
  });

  expect(summary).toMatchObject({ planned: 3, committed: 2 });
  expect(summary.failed).toEqual([asked[1]]);
  expect(imported).toBe(0);
});

test("fails only the night whose connection drops", async ({ databaseUrl }) => {
  const folder = await folderImport(syntheticFolder(9));
  const folders = await readdir(join(folder.core.config.cpapDataPath, "DATALOG"));
  const [night] = folders
    .map((name) => Temporal.PlainDate.from(name))
    .toSorted((a, b) => Temporal.PlainDate.compare(a, b));
  // A connection emits an `error` event when it drops. This test uses a pool from `testDb`, which adds
  // an `error` listener to each connection. With a pool from `poolFor`, the event would crash the test.
  const db = testDb(databaseUrl);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    await client.query(`
      create function derived.drop_connection() returns trigger language plpgsql as
        'begin perform pg_terminate_backend(pg_backend_pid()); return new; end';
      create trigger drop_connection before insert on derived.nights
        for each row when (new.night = '${String(night)}' and new.arrived_at is not null)
        execute function derived.drop_connection()`);

    return await importFolder(folder, { client, pool: db.write.pool });
  });

  expect(summary).toMatchObject({ planned: 9, committed: 8 });
  expect(summary.failed).toEqual([night]);
});

test("a poll's `failed` list includes the nights that no writer took", async ({ databaseUrl }) => {
  const folder = await folderImport(syntheticFolder(9));
  const pool = poolFor(databaseUrl);
  vi.spyOn(pool, "connect").mockImplementation(() => {
    throw new Error("synthetic failure");
  });

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    return await importFolder(folder, { client, pool });
  });

  expect(summary).toMatchObject({ planned: 9, committed: 0 });
  expect(summary.failed).toHaveLength(9);
});

test("stops taking nights after the session that holds the advisory lock ends", async ({
  databaseUrl,
}) => {
  const base = await folderImport(syntheticFolder(9));

  await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    const ended = Promise.withResolvers<undefined>();
    client.on("error", () => undefined);
    client.on("end", () => {
      ended.resolve(undefined);
    });
    let ending = false;
    const folder = beforeEachNight(base, async () => {
      if (!ending) {
        ending = true;
        await client.query("select pg_terminate_backend(pg_backend_pid())").catch(() => undefined);
      }

      await ended.promise;
    });

    await expect(importFolder(folder, { client, pool: poolFor(databaseUrl) })).rejects.toThrow();
  });

  // Each of the 4 writers can take one night before the session ends.
  expect(
    await withClient(databaseUrl, async (client) => await count(client, "nights")),
  ).toBeLessThanOrEqual(4);
});

test("imports nothing and returns a null STR.edf count while STR.edf isn't ready", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));
  const now = folder.core.clock();

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    // A poll's first look at a file makes it wait 2 minutes.
    return await importFolder(folder, { client, pool: poolFor(databaseUrl), now });
  });

  expect(summary).toEqual({ planned: 0, committed: 0, failed: [], nightsBeforeStr: null });
});

test("plans zero nights on a second pass that reads `imported` from the files table", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));
  const state: PollState = { seen: new Map(), percentilesDue: true };

  const second = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    await importFolder(folder, { client, pool: poolFor(databaseUrl), state });

    return await importFolder(folder, {
      client,
      pool: poolFor(databaseUrl),
      imported: await importedVersions(client),
      state,
    });
  });

  expect(second).toEqual({ planned: 0, committed: 0, failed: [], nightsBeforeStr: 0 });
});

test("skips the STR.edf tables while Identification.tgt is missing, and writes them on a later pass", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));
  const root = folder.core.config.cpapDataPath;
  const identification = await readFile(join(root, "Identification.tgt"));
  await rm(join(root, "Identification.tgt"));

  const { before, after } = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    await importFolder(folder, { client, pool: poolFor(databaseUrl) });
    const before = await count(client, "daily_usage");
    await writeFile(join(root, "Identification.tgt"), identification);
    await importFolder(folder, {
      client,
      pool: poolFor(databaseUrl),
      imported: await importedVersions(client),
    });

    return { before, after: await count(client, "daily_usage") };
  });

  expect(before).toBe(0);
  expect(after).toBeGreaterThan(0);
});

test("takes a connection for each night and opens at most four connections", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(9));
  const pool = poolFor(databaseUrl);
  let acquired = 0;
  let opened = 0;
  pool.on("acquire", () => {
    acquired += 1;
  });
  pool.on("connect", () => {
    opened += 1;
  });

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    return await importFolder(folder, { client, pool });
  });

  expect(summary).toMatchObject({ planned: 9, committed: 9, failed: [] });
  expect(acquired).toBeGreaterThanOrEqual(9);
  expect(opened).toBeLessThanOrEqual(4);
});

test("keeps at most two nights per worker computing or waiting for a write", async ({
  databaseUrl,
}) => {
  const base = await folderImport(syntheticFolder(9));
  // testCore sets one worker, so the window is 2 nights.
  const window = base.core.config.ingestWorkers * 2;
  const counter = new pg.Client(databaseUrl);
  await counter.connect();
  onTestFinished(async () => {
    await counter.end();
  });
  const committedAtStart: number[] = [];
  const folder = beforeEachNight(base, async () => {
    const slot = committedAtStart.push(-1) - 1;
    committedAtStart[slot] = await count(counter, "nights");
  });

  await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    await importFolder(folder, { client, pool: poolFor(databaseUrl) });
  });

  expect(committedAtStart).toHaveLength(9);
  // When night k starts, each of the other 3 writers may still be writing a night.
  committedAtStart.forEach((committed, k) => {
    expect(committed, `night ${String(k)}`).toBeGreaterThanOrEqual(k - window - 3);
  });
});

/** One data point's attributes and value. */
type Point = { attributes: unknown; value: unknown };

/** Collects the metrics recorded since the last call, and returns each metric's data points by name. */
async function collectPoints(): Promise<Map<string, Point[]>> {
  const { resourceMetrics } = await metricReader.collect();

  return new Map(
    resourceMetrics.scopeMetrics
      .flatMap((scope) => scope.metrics)
      .map(({ descriptor, dataPoints }) => [
        descriptor.name,
        dataPoints.map(({ attributes, value }) => ({ attributes, value })),
      ]),
  );
}

test("records the row counts, files read, and step durations of the computed nights", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));
  const tables = [
    "segments",
    "sessions",
    "events",
    "disconnections",
    "adjustments",
    "samples",
    "breaths",
  ];
  await collectPoints();

  const { rows, files } = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    await importFolder(folder, { client, pool: poolFor(databaseUrl) });
    const rows: Point[] = [];

    for (const table of tables) {
      rows.push({ attributes: { "airway.table": table }, value: await count(client, table) });
    }

    const files = await client.query(
      "select kind, checksum, count(*)::int as n from derived.files where kind in ('brp', 'pld', 'eve') group by kind, checksum",
    );

    return { rows, files: files.rows };
  });

  const points = await collectPoints();
  expect(points.get("airway.ingest.rows")).toEqual(rows);
  const read = z
    .array(z.object({ kind: z.string(), checksum: z.string(), n: z.number() }))
    .parse(files)
    .map(({ kind, checksum, n }) => ({
      attributes: { "airway.file.kind": kind, "airway.file.checksum": checksum, outcome: "ok" },
      value: n,
    }));
  expect(read).toContainEqual(
    expect.objectContaining({
      attributes: { "airway.file.kind": "eve", "airway.file.checksum": "match", outcome: "ok" },
    }),
  );
  expect(points.get("airway.ingest.files_read")).toHaveLength(read.length);
  expect(points.get("airway.ingest.files_read")).toEqual(expect.arrayContaining(read));
  expect(points.get("airway.ingest.step.duration")?.map(({ attributes }) => attributes)).toEqual(
    ["segments", "events", "samples", "breaths"].map((step) => ({ "airway.ingest.step": step })),
  );
});

test("counts one `pld` read error when a night fails on its PLD file", async ({ databaseUrl }) => {
  const base = await folderImport(syntheticFolder(1));
  const folder: FolderImport = {
    ...base,
    startThreads: () => {
      const threads = base.startThreads();

      return {
        ...threads,
        run: async (message) => {
          if (message.kind !== "night") {
            return await threads.run(message);
          }

          const { files } = transformer.deserialize<NightFiles>(message.task);
          const pld = files.find(({ kind }) => kind === FileKind.Pld);
          const cause = new Error("synthetic failure");

          return toNightFailed(new ReadFailed(pld?.path ?? "no PLD file", { cause }));
        },
      };
    },
  };
  await collectPoints();

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    return await importFolder(folder, { client, pool: poolFor(databaseUrl) });
  });

  expect(summary).toMatchObject({ planned: 1, committed: 0 });
  expect((await collectPoints()).get("airway.ingest.files_read")).toEqual([
    { attributes: { "airway.file.kind": "pld", outcome: "error" }, value: 1 },
  ]);
});
