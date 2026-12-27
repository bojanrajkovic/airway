import pg from "pg";
import { expect } from "vitest";
import { z } from "zod";
import { buildDerivedTables } from "@airway/derived/ddl";
import { test } from "@airway/testing/postgres";
import { generateSyntheticNights } from "../src/model.ts";
import { Patient } from "../src/patients.ts";
import { synthesize } from "../src/synthesize.ts";

const zone = "America/New_York";
const Columns = z.array(z.object({ table: z.string(), column: z.string() }));

const columnsOf = (row: object): string[] =>
  Object.entries(row).flatMap(([key, value]: [string, unknown]) =>
    key === "signals" && typeof value === "object" && value !== null ? Object.keys(value) : [key],
  );

// COPY sets a column that rows.ts leaves out to null without an error, so this test compares
// rows.ts's columns with ddl.ts's. Postgres computes the generated columns, so rows.ts omits them.
test("builds rows with exactly the columns of each derived table", async ({ databaseUrl }) => {
  const [first, second] = generateSyntheticNights({ seed: 7, nights: 2 }).nights;

  if (first === undefined || second === undefined) {
    throw new Error("expected two nights");
  }

  // Changes a setting on the second night so that synthesize builds a settings_changes row.
  const raised = { ...second, str: { ...second.str, "S.AS.MaxPress": 14 } };
  const { rows } = synthesize([first, raised], zone, {
    patient: Patient.Child,
    arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
  });

  const client = new pg.Client(databaseUrl);
  await client.connect();

  const tables = await (async () => {
    try {
      await client.query(buildDerivedTables("derived"));
      const result = await client.query(
        `select table_name as table, column_name as column from information_schema.columns
         where table_schema = 'derived' and is_generated = 'NEVER'`,
      );

      return Columns.parse(result.rows);
    } finally {
      await client.end();
    }
  })();

  for (const [table, list] of Object.entries(rows)) {
    const [row] = list;

    expect(row, table).toBeDefined();
    expect(new Set(columnsOf(row ?? {})), table).toEqual(
      new Set(tables.filter((entry) => entry.table === table).map((entry) => entry.column)),
    );
  }

  // synthesize builds rows for every derived table except meta and period_percentiles, which a
  // load computes.
  expect(new Set(tables.map((entry) => entry.table))).toEqual(
    new Set([...Object.keys(rows), "meta", "period_percentiles"]),
  );
});
