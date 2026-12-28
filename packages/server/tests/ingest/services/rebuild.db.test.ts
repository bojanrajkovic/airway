import { readdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { expect, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { listEdgeCaseNames } from "@airway/synthetic/cases";
import { DERIVED_VERSION, buildDerivedIndexStatements } from "@airway/derived/ddl";
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import type { ImportSummary } from "../../../src/ingest/services/import.ts";
import { RebuildRefused } from "../../../src/ingest/services/rebuild.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import {
  beforeEachNight,
  folderImport,
  restartedFolder,
  synthesizedNights,
  syntheticFolder,
  type FolderImport,
} from "../../support/cpap-folder.ts";

const { spans } = inMemoryTelemetry();

const lockTimeout = Temporal.Duration.from({ seconds: 1 });
const INDEX_NAMES = buildDerivedIndexStatements("derived").map(
  ({ sql }) => /create index (\w+)/v.exec(sql)?.[1],
);

/** Returns a pool for the test's database with no derived schemas left from an earlier test. */
async function cleanPool(databaseUrl: string): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  onTestFinished(async () => {
    await pool.end();
  });
  await pool.query(
    "drop schema if exists derived cascade; drop schema if exists derived_next cascade; drop schema if exists derived_old cascade; drop schema if exists card cascade",
  );

  return pool;
}

const run = async (
  { core, startThreads }: FolderImport,
  pool: pg.Pool,
  allowDroppedNights = false,
): Promise<ImportSummary> =>
  await new IngestModule(core, pool, startThreads).rebuilder.run({
    allowDroppedNights,
    lockTimeout,
  });

async function count(pool: pg.Pool | pg.Client, table: string): Promise<number> {
  const { rows } = await pool.query(`select count(*)::int as n from ${table}`);

  return z.object({ n: z.number() }).parse(rows[0]).n;
}

async function schemas(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query(
    "select nspname from pg_namespace where nspname like 'derived%' order by nspname",
  );

  return z
    .array(z.object({ nspname: z.string() }))
    .parse(rows)
    .map(({ nspname }) => nspname);
}

/** Calls `check` every 50 ms until it returns true, and fails after 20 s. */
async function until(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;

  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error("condition not met within 20 s");
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test(
  "rebuilds a folder with every edge case into the rows that synthesize returns",
  // Building and importing every case takes a few seconds, and Vitest's default timeout is 5 s.
  { timeout: 30_000 },
  async ({ databaseUrl }) => {
    const pool = await cleanPool(databaseUrl);
    const { files, rows } = synthesizedNights(listEdgeCaseNames("all"), 2);

    const summary = await run(await folderImport(files), pool);

    expect(summary.failed).toEqual([]);
    for (const table of [
      "nights",
      "sessions",
      "segments",
      "events",
      "disconnections",
      "adjustments",
      "samples",
      "breaths",
    ] as const) {
      expect(await count(pool, `derived.${table}`), table).toBe(rows[table].length);
    }

    const { rows: meta } = await pool.query("select derived_version from derived.meta");
    expect(meta).toEqual([{ derived_version: DERIVED_VERSION }]);
    expect(await schemas(pool)).toEqual(["derived"]);
  },
);

test("builds every index and adds the foreign keys after the load", async ({ databaseUrl }) => {
  const pool = await cleanPool(databaseUrl);

  await run(await folderImport(syntheticFolder(1)), pool);

  const { rows: indexes } = await pool.query(
    "select indexname from pg_indexes where schemaname = 'derived' and indexname = any($1)",
    [INDEX_NAMES],
  );
  const { rows: keys } = await pool.query(
    `select conrelid::regclass::text as "table" from pg_constraint
     where contype = 'f' and confrelid = 'derived.segments'::regclass
       and conrelid::regclass::text = any($1) order by 1`,
    [["derived.breaths", "derived.files", "derived.samples"]],
  );
  expect(indexes).toHaveLength(INDEX_NAMES.length);
  expect(keys).toEqual([
    { table: "derived.breaths" },
    { table: "derived.files" },
    { table: "derived.samples" },
  ]);
});

test("lets a query that started before the swap finish on the old tables, and runs new queries on the new tables", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(3));
  await run(folder, pool);
  // Leaves the old tables one night short, so the two builds differ.
  await pool.query(
    "delete from derived.nights where night = (select min(night) from derived.nights)",
  );
  const reader = new pg.Client(databaseUrl);
  await reader.connect();
  onTestFinished(async () => {
    await reader.end();
  });

  await reader.query("begin");
  const before = await count(reader, "derived.nights");
  const pending = run(folder, pool);
  await until(async () => (await count(pool, "derived.nights")) === 3);
  const oldWhileOpen = await count(reader, "derived_old.nights");
  await reader.query("commit");
  await pending;

  expect(before).toBe(2);
  expect(oldWhileOpen).toBe(2);
  expect(await schemas(pool)).toEqual(["derived"]);
});

test("fails with str_not_ready, skips the indexes, and keeps derived while STR.edf is in its 2-minute wait", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(2));
  await run(folder, pool);
  const str = join(folder.core.config.cpapDataPath, "STR.edf");
  await writeFile(str, await readFile(str));
  spans.reset();

  await expect(
    run({ ...folder, core: { ...folder.core, clock: () => Temporal.Now.instant() } }, pool),
  ).rejects.toThrow(new RebuildRefused({ kind: "str_not_ready" }));

  expect(spans.getFinishedSpans().map(({ name }) => name)).not.toContain("Importer.finishTables");
  expect(await count(pool, "derived.nights")).toBe(2);
  expect(await schemas(pool)).toEqual(["derived"]);
});

test("rebuilds a fresh copy at once when the copy preserved the files' old mtimes", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(2));
  const root = folder.core.config.cpapDataPath;
  const dayAgo = new Date(Date.now() - 86_400_000);

  // Writing the folder set every ctime to now. Set every mtime to a day ago, as a copy that
  // preserves file times would.
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      await utimes(join(entry.parentPath, entry.name), dayAgo, dayAgo);
    }
  }

  await run({ ...folder, core: { ...folder.core, clock: () => Temporal.Now.instant() } }, pool);

  expect(await count(pool, "derived.nights")).toBe(2);
});

test("fails with nothing_imported when every night fails, and keeps derived", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const files = syntheticFolder(2);
  await run(await folderImport(files), pool);

  await expect(run(await folderImport(files, () => true), pool)).rejects.toThrow(
    new RebuildRefused({ kind: "nothing_imported" }),
  );

  expect(await count(pool, "derived.nights")).toBe(2);
  expect(await schemas(pool)).toEqual(["derived"]);
});

/**
 * Returns a copy of `folder` that runs `act` before it computes the seventh night. The seventh compute
 * starts when a writer takes the fifth night, so one of the 4 writers has already finished a night.
 */
function duringLoad(folder: FolderImport, act: () => Promise<void>): FolderImport {
  let computed = 0;

  return beforeEachNight(folder, async () => {
    computed += 1;

    if (computed === 7) {
      await act();
    }
  });
}

test("swaps in the new tables when one night fails", async ({ databaseUrl }) => {
  const pool = await cleanPool(databaseUrl);
  const files = syntheticFolder(9);
  await run(await folderImport(files), pool);
  let asked = 0;

  const summary = await run(
    await folderImport(files, () => {
      asked += 1;

      return asked === 5;
    }),
    pool,
  );

  expect(summary).toMatchObject({ planned: 9, committed: 8 });
  expect(summary.failed).toHaveLength(1);
  expect(await count(pool, "derived.nights where has_details")).toBe(8);
  expect(await schemas(pool)).toEqual(["derived"]);
});

test("fails with rebuild_stopped and keeps derived when every writer fails to get a connection partway through the load", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(9));
  await run(folder, pool);
  spans.reset();
  const interrupted = duringLoad(folder, async () => {
    const connect = vi.spyOn(pool, "connect");

    // Each of the 4 writers stops at its first failed connection.
    for (let writer = 0; writer < 4; writer += 1) {
      connect.mockImplementationOnce(() => {
        throw new Error("synthetic failure");
      });
    }

    await Promise.resolve();
  });

  await expect(run(interrupted, pool)).rejects.toMatchObject({
    name: "RebuildStopped",
    kind: "rebuild_stopped",
    lockLost: false,
  });

  expect(spans.getFinishedSpans().map(({ name }) => name)).not.toContain("Importer.finishTables");
  expect(await count(pool, "derived.nights")).toBe(9);
  expect(await schemas(pool)).toEqual(["derived"]);
});

test("fails with rebuild_stopped and keeps derived when the session that holds the advisory lock ends partway through the load", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(9));
  await run(folder, pool);
  spans.reset();
  const ended = Promise.withResolvers<undefined>();
  // A rebuild takes the advisory lock on the first connection that it acquires.
  pool.once("acquire", (client: pg.PoolClient) => {
    client.on("error", () => undefined);
    client.once("end", () => {
      ended.resolve(undefined);
    });
  });
  const interrupted = duringLoad(folder, async () => {
    await pool.query(
      `select pg_terminate_backend(pid) from pg_locks
       where locktype = 'advisory'
         and database = (select oid from pg_database where datname = current_database())`,
    );
    await ended.promise;
  });

  await expect(run(interrupted, pool)).rejects.toMatchObject({
    name: "RebuildStopped",
    kind: "rebuild_stopped",
    lockLost: true,
  });

  expect(spans.getFinishedSpans().map(({ name }) => name)).not.toContain("Importer.finishTables");
  expect(await count(pool, "derived.nights")).toBe(9);

  // The rebuild can't drop derived_next on the session that ended, so the next rebuild drops it.
  await run(folder, pool);
  expect(await schemas(pool)).toEqual(["derived"]);
});

test("fails with nights_dropped when a night's folder is gone, and swaps when allowDroppedNights is true", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(3));
  await run(folder, pool);
  const datalog = join(folder.core.config.cpapDataPath, "DATALOG");
  const [first] = (await readdir(datalog)).toSorted((a, b) => a.localeCompare(b));
  await rm(join(datalog, first ?? ""), { recursive: true });

  await expect(run(folder, pool)).rejects.toThrow(
    new RebuildRefused({ kind: "nights_dropped", count: 1 }),
  );
  await run(folder, pool, true);

  // The rebuild writes the dropped night's summary row from STR.edf.
  expect(await count(pool, "derived.nights where has_details")).toBe(2);
  expect(await count(pool, "derived.nights")).toBe(3);

  // The next rebuild succeeds, because the `nights_dropped` check skips nights without detail files.
  await run(folder, pool);
  expect(await count(pool, "derived.nights")).toBe(3);
});

test("replaces a night's summary row when a rebuild finds the night's detail files", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(2));
  const datalog = join(folder.core.config.cpapDataPath, "DATALOG");
  const [night = ""] = await readdir(datalog);
  await rename(join(datalog, night), join(folder.core.config.cpapDataPath, "later"));
  await run(folder, pool);
  expect(await count(pool, "derived.nights where not has_details")).toBe(1);

  await rename(join(folder.core.config.cpapDataPath, "later"), join(datalog, night));
  await run(folder, pool);

  expect(await count(pool, "derived.nights where has_details")).toBe(2);
  expect(await count(pool, "derived.nights")).toBe(2);
});

/** Reads the rows of the STR.edf tables, and the dates of the stored nights. */
async function strRows(pool: pg.Pool): Promise<unknown[]> {
  const results = await Promise.all(
    [
      "select night::text from derived.nights order by night",
      "select day::text, usage from derived.daily_usage order by day",
      "select night::text, setting, old_value, new_value from derived.settings_changes order by night, setting",
    ].map(async (sql) => await pool.query(sql)),
  );

  return results.map(({ rows }): unknown => rows);
}

test("a poll and a rebuild keep the nights, usage, and settings changes from before STR.edf restarted", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(4));
  const ingest = new IngestModule(folder.core, pool, folder.startThreads);
  await run(folder, pool);
  const before = await strRows(pool);
  const str = restartedFolder(4, 2).find(({ path }) => path === "STR.edf");
  await writeFile(join(folder.core.config.cpapDataPath, "STR.edf"), str?.bytes ?? "");

  await withClient(databaseUrl, async (client) => {
    await ingest.importer.importFolder(
      {
        schema: "derived",
        client,
        pool,
        imported: [],
        state: { seen: new Map(), percentilesDue: true },
        now: folder.core.clock().subtract({ minutes: 3 }),
      },
      folder.core.logger,
    );
  });
  const polled = await strRows(pool);
  await run(folder, pool);

  expect(before[0]).toHaveLength(4);
  expect(polled).toEqual(before);
  expect(await strRows(pool)).toEqual(before);
});

test("fails with nights_dropped when no saved STR.edf day covers a stored night", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  await run(await folderImport(syntheticFolder(4)), pool);
  const restarted = await folderImport(restartedFolder(4, 2));
  await pool.query("drop schema if exists card cascade");

  await expect(run(restarted, pool)).rejects.toThrow(
    new RebuildRefused({ kind: "nights_dropped", count: 2 }),
  );
  expect(await count(pool, "derived.nights")).toBe(4);
  expect(await schemas(pool)).toEqual(["derived"]);

  await run(restarted, pool, true);
  expect(await count(pool, "derived.nights")).toBe(2);
});

test("fails with nights_dropped when every file of a stored night is rejected", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  const folder = await folderImport(syntheticFolder(2));
  await run(folder, pool);
  const datalog = join(folder.core.config.cpapDataPath, "DATALOG");
  const [night = ""] = await readdir(datalog);

  for (const name of await readdir(join(datalog, night))) {
    const path = join(datalog, night, name);
    await (name.endsWith(".crc") ? rm(path) : writeFile(path, "truncated"));
  }

  await expect(run(folder, pool)).rejects.toThrow(
    new RebuildRefused({ kind: "nights_dropped", count: 1 }),
  );
});

test("rebuilds after a crashed rebuild left derived_old and derived_next behind", async ({
  databaseUrl,
}) => {
  const pool = await cleanPool(databaseUrl);
  await pool.query("create schema derived_old; create schema derived_next");

  const summary = await run(await folderImport(syntheticFolder(2)), pool);

  expect(summary).toMatchObject({ planned: 2, committed: 2 });
  expect(await schemas(pool)).toEqual(["derived"]);
});

// After the load, the rebuild runs both statements of a pair at the same time. The `fails`
// statement fails while the `slow` statement is still running.
test.for([
  { fails: "create index samples_ts ", slow: "create index samples_night_ts " },
  { fails: "create index samples_ts ", slow: "alter table derived_next.files " },
  {
    fails: "alter table derived_next.samples ",
    slow: "insert into derived_next.period_percentiles ",
  },
])(
  'waits for "$slow" to finish before it drops derived_next, when "$fails" fails',
  async ({ fails, slow }, { databaseUrl }) => {
    const pool = await cleanPool(databaseUrl);
    // Event triggers run for each statement that builds an index, adds a foreign key, or drops a
    // schema. An insert trigger runs for the percentile statements. The triggers raise an error in
    // the `fails` statement. They make the `slow` statement wait 1 second and then log it. They
    // also log the statement that drops derived_next when that statement starts.
    await pool.query(`
      create table statement_log (at timestamptz not null, statement text not null);
      create function wait_and_log() returns void language plpgsql as $$ begin
        if position('${slow}' in current_query()) > 0 then
          perform pg_sleep(1);
          insert into statement_log values (clock_timestamp(), 'slow');
        end if;
      end $$;
      create function on_insert() returns trigger language plpgsql as $$ begin
        perform wait_and_log();
        return null;
      end $$;
      create function on_ddl() returns event_trigger language plpgsql as $$ begin
        if tg_tag = 'CREATE TABLE' then
          if to_regclass('derived_next.period_percentiles') is not null then
            create or replace trigger percentiles_inserted
              after insert on derived_next.period_percentiles execute function on_insert();
          end if;
        elsif position('${fails}' in current_query()) > 0 then
          raise exception 'synthetic failure';
        elsif current_query() = 'drop schema if exists derived_next cascade' then
          insert into statement_log values (clock_timestamp(), 'drop');
        else
          perform wait_and_log();
        end if;
      end $$;
      create event trigger log_start on ddl_command_start
        when tag in ('DROP SCHEMA') execute function on_ddl();
      create event trigger log_end on ddl_command_end
        when tag in ('CREATE TABLE', 'CREATE INDEX', 'ALTER TABLE') execute function on_ddl();
    `);
    onTestFinished(async () => {
      await pool.query(
        `drop event trigger log_start; drop event trigger log_end;
         drop function on_ddl; drop function on_insert cascade; drop function wait_and_log;
         drop table statement_log`,
      );
    });

    await expect(run(await folderImport(syntheticFolder(1)), pool)).rejects.toThrow(
      "synthetic failure",
    );

    const { rows } = await pool.query(
      "select statement from statement_log group by statement order by max(at)",
    );
    expect(rows).toMatchObject([{ statement: "slow" }, { statement: "drop" }]);
    expect(await schemas(pool)).toEqual([]);
  },
);
