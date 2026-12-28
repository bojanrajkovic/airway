import { DATASETS } from "@airway/contract/registry/datasets";
import { render, type Column } from "@airway/contract/registry/define";
import { test, withClient } from "@airway/testing/postgres";
import pg from "pg";
import { expect } from "vitest";
import { z } from "zod";
import { buildDerivedIndexes, buildDerivedKeys, buildDerivedTables } from "../src/ddl.ts";

const NIGHT_TABLES = [
  "files",
  "sessions",
  "segments",
  "events",
  "disconnections",
  "adjustments",
  "samples",
  "breaths",
] as const;
const Tables = z.array(z.object({ name: z.string(), persistence: z.string() }));
const Counts = z.array(
  z.object({ name: z.string(), night: z.string().nullable(), rows: z.number() }),
);

// `TYPES` maps each column kind to the Postgres types that a column of that kind may have. It
// leaves out numeric because pg returns numeric as a string.
const { FLOAT8, INT2, INT4, BOOL, TIMESTAMPTZ, DATE, TEXT } = pg.types.builtins;
const TYPES: Record<Column["kind"], readonly number[]> = {
  number: [FLOAT8, INT4],
  integer: [INT2, INT4],
  boolean: [BOOL],
  timestamp: [TIMESTAMPTZ],
  date: [DATE],
  enum: [TEXT],
};

/** Returns SQL that inserts `night` and one row for it in each table of `NIGHT_TABLES`. */
const nightRows = (night: string): string => `
insert into derived.nights (night, sessions, expected_sessions, session_count_approximate,
  longest_stretch, obstructive_apneas, central_apneas, unclassified_apneas, hypopneas, arousals,
  events_outside_mask_on, ahi_check, rule_set, possibly_corrupted, arrived_at)
values ('${night}', 1, 1, false, 480, 1, 0, 0, 0, 0, 0, 'match', 'pediatric', false, '${night}T14:00Z');
insert into derived.sessions (night, session, ts, ended_at, source)
values ('${night}', 1, '${night}T02:00Z', '${night}T10:00Z', 'str');
insert into derived.segments (night, segment, session, ts, ended_at)
values ('${night}', 1, 1, '${night}T02:00Z', '${night}T10:00Z');
insert into derived.files (path, kind, night, segment, size, sha256, ctime, checksum, bad_records)
values ('DATALOG/${night}/BRP.edf', 'brp', '${night}', 1, 1024, 'abc', '${night}T14:00Z', 'match', 0);
insert into derived.events (night, session, ts, duration, type, source, outside_mask_on)
values ('${night}', 1, '${night}T03:00Z', 12, 'obstructive_apnea', 'resmed', false),
       ('${night}', null, '${night}T11:00Z', 10, 'hypopnea', 'resmed', true);
insert into derived.disconnections (night, session, ts, ended_at)
values ('${night}', 1, '${night}T03:00Z', '${night}T03:01Z');
insert into derived.adjustments (night, adjustment, events, minutes)
values ('${night}', 'hose_disconnected', 1, 1);
insert into derived.samples (night, segment, session, ts, leak)
values ('${night}', 1, 1, '${night}T02:00Z', 0.4);
insert into derived.breaths (night, segment, session, ts, duration, amplitude, inspiratory_volume)
values ('${night}', 1, 1, '${night}T02:00Z', 3.2, 0.3, 0.25);`;

// The file's tests share one database, so each test that uses `derived` recreates the schema.
const freshDerived =
  "drop schema if exists derived cascade;" +
  buildDerivedTables("derived") +
  buildDerivedIndexes("derived") +
  buildDerivedKeys("derived");

const countsByNight = NIGHT_TABLES.map(
  (table) =>
    `select '${table}' as name, night::text as night, count(*)::int as rows from derived.${table} group by night`,
).join(" union all ");

test("creates every table in derived_next as a logged table", async ({ databaseUrl }) => {
  const tables = await withClient(databaseUrl, async (client) => {
    await client.query(
      buildDerivedTables("derived_next") +
        buildDerivedIndexes("derived_next") +
        buildDerivedKeys("derived_next"),
    );
    const result = await client.query(
      `select relname as name, relpersistence as persistence from pg_class
       where relnamespace = 'derived_next'::regnamespace and relkind = 'r' order by relname`,
    );

    return Tables.parse(result.rows);
  });

  expect(tables.map(({ name }) => name)).toEqual([
    "adjustments",
    "breaths",
    "daily_usage",
    "device",
    "disconnections",
    "events",
    "files",
    "meta",
    "nights",
    "period_percentiles",
    "samples",
    "segments",
    "sessions",
    "settings_changes",
  ]);
  expect(tables.filter(({ persistence }) => persistence !== "p")).toEqual([]);
});

test("foreign keys reject samples and files that don't match an existing segment", async ({
  databaseUrl,
}) => {
  await withClient(databaseUrl, async (client) => {
    await client.query(freshDerived);
    await client.query(nightRows("2030-01-01"));

    // Segment 1 belongs to session 1, so Postgres rejects a sample in segment 1 and session 2.
    await expect(
      client.query(
        `insert into derived.samples (night, segment, session, ts) values ('2030-01-01', 1, 2, now())`,
      ),
    ).rejects.toThrow(/foreign key/v);

    // A segment can't go while a file names it, and a file can't name a missing segment.
    await expect(
      client.query(`delete from derived.segments where night = '2030-01-01'`),
    ).rejects.toThrow(/foreign key/v);
    await expect(
      client.query(
        `update derived.files set segment = 9 where path = 'DATALOG/2030-01-01/BRP.edf'`,
      ),
    ).rejects.toThrow(/foreign key/v);
  });
});

test("deleting a night removes only that night's rows from every table", async ({
  databaseUrl,
}) => {
  const counts = await withClient(databaseUrl, async (client) => {
    await client.query(freshDerived);
    await client.query(nightRows("2030-01-01") + nightRows("2030-01-02"));
    await client.query(
      `insert into derived.files (path, kind, size, sha256, ctime, checksum, bad_records)
       values ('STR.edf', 'str', 2048, 'def', '2030-01-02T14:00Z', 'unchecked', 0)`,
    );

    await client.query(`delete from derived.nights where night = '2030-01-01'`);
    const result = await client.query(`${countsByNight} order by name, night`);

    return Counts.parse(result.rows);
  });

  expect(counts).toEqual([
    { name: "adjustments", night: "2030-01-02", rows: 1 },
    { name: "breaths", night: "2030-01-02", rows: 1 },
    { name: "disconnections", night: "2030-01-02", rows: 1 },
    { name: "events", night: "2030-01-02", rows: 2 },
    { name: "files", night: "2030-01-02", rows: 1 },
    // The cascade skips STR.edf's row, whose night is null.
    { name: "files", night: null, rows: 1 },
    { name: "samples", night: "2030-01-02", rows: 1 },
    { name: "segments", night: "2030-01-02", rows: 1 },
    { name: "sessions", night: "2030-01-02", rows: 1 },
  ]);
});

test.for(DATASETS)(
  "every $name column's SQL runs against its table and returns its kind's Postgres type",
  async ({ name, columns }, { databaseUrl }) => {
    await withClient(databaseUrl, async (client) => {
      await client.query(freshDerived);

      const selected = columns.map(
        ({ name: column, sql }, index) =>
          `${sql === undefined ? pg.escapeIdentifier(column) : render(sql, { homeZone: 1 })} as c${index.toFixed(0)}`,
      );
      // The filter uses $1 in every statement, so the zone binds even where no column needs it.
      const statement = `select ${selected.join(", ")} from derived.${name} where $1::text is not null`;
      const result = await client.query(statement, ["America/Chicago"]);

      const mistyped = columns.filter(
        ({ kind }, index) => !TYPES[kind].includes(result.fields[index]?.dataTypeID ?? 0),
      );

      expect(mistyped.map((column) => column.name)).toEqual([]);
    });
  },
);
