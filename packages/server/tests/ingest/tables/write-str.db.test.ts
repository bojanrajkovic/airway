import { pino } from "pino";
import { expect } from "vitest";
import { z } from "zod";
import { FileChecksum } from "@airway/contract/derived/values";
import { buildDerivedIndexes, buildDerivedKeys, buildDerivedTables } from "@airway/derived/ddl";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { test, withClient } from "@airway/testing/postgres";
import { parseIdentification } from "../../../src/ingest/files/identification.ts";
import { readStr } from "../../../src/ingest/files/str.ts";
import { StrWriter } from "../../../src/ingest/tables/write-str.ts";
import { fileStates, synthesizedNights } from "../../support/cpap-folder.ts";

const { files, rows } = synthesizedNights([
  EdgeCaseName.FolderlessDay,
  EdgeCaseName.UnusedDays,
  EdgeCaseName.SettingsChange,
]);
const bytesOf = (path: string): Uint8Array =>
  files.find((file) => file.path === path)?.bytes ?? new Uint8Array();
const input = {
  str: readStr(bytesOf("STR.edf")),
  identification: {
    device: parseIdentification(bytesOf("Identification.tgt")),
    check: FileChecksum.Match,
  },
  files: fileStates(files).ready.filter(({ night }) => night === null),
};
// The patient turns 18 long after the synthetic nights.
const CONFIG = {
  timeZone: "America/New_York",
  patient: {
    name: "Test",
    birthDate: Temporal.PlainDate.from("2025-01-01"),
    adultRulesFrom13: false,
  },
};
const writer = new StrWriter(pino({ level: "silent" }), CONFIG);

// The tests in this file share one database, so each test drops and recreates the `derived` schema.
const FRESH = `drop schema if exists derived cascade; ${buildDerivedTables("derived")} ${buildDerivedIndexes("derived")} ${buildDerivedKeys("derived")}`;

test("writes the STR.edf tables, the device row, and the root files' `files` rows that synthesize expects", async ({
  databaseUrl,
}) => {
  const written = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    // A second write must replace the first one's rows.
    await writer.write(client, "derived", input);
    await writer.write(client, "derived", input);

    const query = async <T extends z.ZodType>(schema: T, sql: string): Promise<z.infer<T>[]> =>
      z.array(schema).parse((await client.query(sql)).rows);

    return {
      usage: await query(
        z.object({ day: z.string(), usage: z.number() }),
        "select day::text as day, usage from derived.daily_usage order by day",
      ),
      changes: await query(
        z.object({
          night: z.string(),
          setting: z.string(),
          old_value: z.number().nullable(),
          new_value: z.number().nullable(),
        }),
        "select night::text as night, setting, old_value, new_value from derived.settings_changes order by night, setting",
      ),
      device: await query(
        z.object({ serial: z.string(), model: z.string() }),
        "select serial, model from derived.device",
      ),
      files: await query(
        z.object({
          path: z.string(),
          kind: z.string(),
          size: z.number(),
          sha256: z.string(),
          checksum: z.string(),
          bad_records: z.number().nullable(),
        }),
        "select path, kind, size::int as size, sha256, checksum, bad_records from derived.files order by path",
      ),
    };
  });
  const fileRows = rows.files.filter(({ night }) => night === null);

  expect(written.usage).toEqual(
    rows.daily_usage.map(({ day, usage }) => ({ day: day.toString(), usage })),
  );
  expect(written.usage.some(({ usage }) => usage === 0)).toBe(true);
  expect(written.changes).toEqual(
    rows.settings_changes.map((change) => ({ ...change, night: change.night.toString() })),
  );
  expect(written.changes).not.toEqual([]);
  expect(written.device).toEqual(rows.device);
  expect(written.files).toEqual(
    fileRows
      .map(({ path, kind, size, sha256, checksum, bad_records }) => ({
        path,
        kind,
        size,
        sha256,
        checksum,
        bad_records,
      }))
      .toSorted((a, b) => a.path.localeCompare(b.path)),
  );
});

test("counts the nights older than the first used day", async ({ databaseUrl }) => {
  const [before, after] = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    const counted = async (): Promise<number> =>
      await writer.checkHistory(client, "derived", input.str);
    const none = await counted();
    const first = input.str.days.find(({ used }) => used)?.day.subtract({ days: 30 });

    await client.query(
      `insert into derived.nights (night, sessions, expected_sessions, session_count_approximate,
         longest_stretch, obstructive_apneas, central_apneas, unclassified_apneas, hypopneas,
         arousals, events_outside_mask_on, ahi_check, rule_set, possibly_corrupted, arrived_at)
       values ($1, 1, 1, false, 480, 0, 0, 0, 0, 0, 0, 'match', 'pediatric', false, now())`,
      [first?.toString()],
    );

    return [none, await counted()];
  });

  expect([before, after]).toEqual([0, 1]);
});

test("writes a summary row for each night without detail files, and doesn't change a detailed night's row", async ({
  databaseUrl,
}) => {
  const used = input.str.days.filter((day) => day.used).map(({ day }) => day.toString());
  const [detailed] = used;
  const Nights = z.array(
    z.object({
      night: z.string(),
      sessions: z.number().nullable(),
      usage: z.number().nullable(),
      hypopneas: z.number().nullable(),
      rule_set: z.string(),
      has_details: z.boolean(),
    }),
  );

  const [first, second] = await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
    const write = async (): Promise<z.infer<typeof Nights>> => {
      await writer.write(client, "derived", input);

      return Nights.parse(
        (
          await client.query(
            "select night::text as night, sessions, usage, hypopneas, rule_set, has_details from derived.nights order by night",
          )
        ).rows,
      );
    };

    const before = await write();

    await client.query(
      "update derived.nights set hypopneas = 7, usage = 1, arrived_at = now() where night = $1",
      [detailed],
    );

    return [before, await write()];
  });

  expect(first.map(({ night }) => night)).toEqual(used);
  expect(
    first.every(
      ({ usage, hypopneas, rule_set, has_details }) =>
        (usage ?? 0) > 0 && hypopneas === null && rule_set === "pediatric" && !has_details,
    ),
  ).toBe(true);
  expect(second[0]).toMatchObject({ night: detailed, usage: 1, hypopneas: 7, has_details: true });
  expect(second.slice(1)).toEqual(first.slice(1));
});
