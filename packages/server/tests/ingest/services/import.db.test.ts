import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { errAsync, ResultAsync } from "neverthrow";
import pg from "pg";
import { expect, onTestFinished } from "vitest";
import { z } from "zod";
import { derivedIndexes, derivedKeys, derivedTables } from "@airway/contract/derived/ddl";
import { FileKind } from "@airway/contract/derived/values";
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import type { Importer, ImportState, ImportTarget } from "../../../src/ingest/services/import.ts";
import type { SeenFile } from "../../../src/ingest/files/readiness.ts";
import type { ScannedFile } from "../../../src/ingest/files/scan.ts";
import type { ImportedFile } from "../../../src/ingest/files/versions.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import { folderImport, syntheticFolder, type FolderImport } from "../../support/cpap-folder.ts";

const { metricReader } = inMemoryTelemetry();

// The tests in this file share one database, so each test drops and recreates the `derived` schema.
const FRESH = `drop schema if exists derived cascade; ${derivedTables("derived")} ${derivedIndexes("derived")} ${derivedKeys("derived")}`;

/** Returns a pool for the test's database that closes when the test finishes. */
function poolFor(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  onTestFinished(async () => {
    await pool.end();
  });

  return pool;
}

/**
 * Builds an `IngestModule` from `core` and `nights`, and runs one import pass with its importer.
 */
const importFolder = (
  { core, nights }: FolderImport,
  target: ImportTarget,
  state: ImportState,
): ReturnType<Importer["importFolder"]> =>
  new IngestModule(core, target.pool, nights).importer.importFolder(target, state, core.logger);

const byCtime = (file: ScannedFile): Temporal.Instant => file.ctime;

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
    const summary = (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();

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
    const summary = (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();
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

test("imports nothing and returns a null STR.edf count while STR.edf isn't ready", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));
  const now = folder.core.clock();

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    // A poll's first look at a file makes it wait 2 minutes.
    return (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: () => now },
      )
    )._unsafeUnwrap();
  });

  expect(summary).toEqual({ planned: 0, committed: 0, failed: [], nightsBeforeStr: null });
});

test("plans zero nights on a second pass that reads `imported` from the files table", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));
  const seen = new Map<string, SeenFile>();

  const second = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: seen, since: byCtime },
      )
    )._unsafeUnwrap();

    return (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: await importedVersions(client), seen: seen, since: byCtime },
      )
    )._unsafeUnwrap();
  });

  expect(second).toEqual({ planned: 0, committed: 0, failed: [], nightsBeforeStr: 0 });
});

test("deletes a pass's files rows when the percentile recompute fails, so the next pass imports those nights again", async ({
  databaseUrl,
}) => {
  const folder = await folderImport(syntheticFolder(2));

  const { error, files, second } = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    await client.query("alter table derived.period_percentiles rename to hidden");
    const first = await importFolder(
      folder,
      { client, pool: poolFor(databaseUrl), schema: "derived" },
      { imported: [], seen: new Map(), since: byCtime },
    );
    const files = await client.query("select 1 from derived.files where night is not null");
    await client.query("alter table derived.hidden rename to period_percentiles");

    return {
      error: first._unsafeUnwrapErr(),
      files: files.rowCount,
      second: (
        await importFolder(
          folder,
          { client, pool: poolFor(databaseUrl), schema: "derived" },
          { imported: await importedVersions(client), seen: new Map(), since: byCtime },
        )
      )._unsafeUnwrap(),
    };
  });

  expect(error.kind).toBe("write_failed");
  expect(files).toBe(0);
  expect(second).toMatchObject({ planned: 2, committed: 2 });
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
    (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();
    const before = await count(client, "daily_usage");
    await writeFile(join(root, "Identification.tgt"), identification);
    (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: await importedVersions(client), seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();

    return { before, after: await count(client, "daily_usage") };
  });

  expect(before).toBe(0);
  expect(after).toBeGreaterThan(0);
});

test("writes the nights on four connections from the pool", async ({ databaseUrl }) => {
  const folder = await folderImport(syntheticFolder(4));
  const pool = poolFor(databaseUrl);
  let acquired = 0;
  pool.on("acquire", () => {
    acquired += 1;
  });

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    return (
      await importFolder(
        folder,
        { client, pool, schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();
  });

  expect(summary).toMatchObject({ planned: 4, committed: 4, failed: [] });
  expect(acquired).toBe(4);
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
  const folder = {
    ...base,
    nights: {
      compute: (task: Parameters<typeof base.nights.compute>[0]) => {
        committedAtStart.push(-1);
        const slot = committedAtStart.length - 1;

        return ResultAsync.fromSafePromise(
          count(counter, "nights").then((n) => {
            committedAtStart[slot] = n;
          }),
        ).andThen(() => base.nights.compute(task));
      },
    },
  };

  await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();
  });

  expect(committedAtStart).toHaveLength(9);
  // When night k starts, each of the other 3 write connections may still be writing a night.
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
  const tables = ["segments", "sessions", "events", "samples", "breaths"];
  await collectPoints();

  const { rows, files } = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();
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
    nights: {
      compute: ({ files }) => {
        const pld = files.find(({ kind }) => kind === FileKind.Pld);

        return errAsync({ kind: "read_failed", path: pld?.path ?? "no PLD file", cause: null });
      },
    },
  };
  await collectPoints();

  const summary = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);

    return (
      await importFolder(
        folder,
        { client, pool: poolFor(databaseUrl), schema: "derived" },
        { imported: [], seen: new Map(), since: byCtime },
      )
    )._unsafeUnwrap();
  });

  expect(summary).toMatchObject({ planned: 1, committed: 0 });
  expect((await collectPoints()).get("airway.ingest.files_read")).toEqual([
    { attributes: { "airway.file.kind": "pld", outcome: "error" }, value: 1 },
  ]);
});
