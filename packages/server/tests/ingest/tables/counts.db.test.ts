import pg from "pg";
import { expect, onTestFinished } from "vitest";
import { AhiOutcome, FileChecksum } from "@airway/contract/derived/values";
import type { DerivedRows } from "@airway/derived/rows";
import { listEdgeCaseNames } from "@airway/synthetic/cases";
import { test } from "@airway/testing/postgres";
import { countDerived } from "../../../src/ingest/tables/counts.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import { folderImport, synthesizedNights } from "../../support/cpap-folder.ts";

const tally = <T>(items: readonly T[], pick: (item: T) => string | null, value: string): number =>
  items.filter((item) => pick(item) === value).length;

/** Computes the counts that `countDerived` should return for tables holding `rows`. */
const expectedCounts = (rows: DerivedRows) => ({
  nights: rows.nights.length,
  detailedNights: rows.nights.filter(({ arrived_at }) => arrived_at !== null).length,
  segments: rows.segments.length,
  sessions: rows.sessions.length,
  nightsMatchingExpectedSessions: rows.nights.filter(
    ({ sessions, expected_sessions, arrived_at }) =>
      arrived_at !== null && sessions === expected_sessions,
  ).length,
  eventsOutsideMaskOn: rows.nights.reduce(
    (sum, { events_outside_mask_on }) => sum + (events_outside_mask_on ?? 0),
    0,
  ),
  disconnections: rows.disconnections.length,
  eventsExcluded: rows.events.filter(({ excluded_by }) => excluded_by !== null).length,
  nightsByAhiCheck: {
    [AhiOutcome.Match]: tally(rows.nights, (n) => n.ahi_check, AhiOutcome.Match),
    [AhiOutcome.Mismatch]: tally(rows.nights, (n) => n.ahi_check, AhiOutcome.Mismatch),
    [AhiOutcome.NoUsage]: tally(rows.nights, (n) => n.ahi_check, AhiOutcome.NoUsage),
  },
  filesByChecksum: {
    [FileChecksum.Match]: tally(rows.files, (f) => f.checksum, FileChecksum.Match),
    [FileChecksum.Mismatch]: tally(rows.files, (f) => f.checksum, FileChecksum.Mismatch),
    [FileChecksum.Unchecked]: tally(rows.files, (f) => f.checksum, FileChecksum.Unchecked),
  },
  filesWithBadRecords: rows.files.filter(({ bad_records }) => (bad_records ?? 0) > 0).length,
});

test(
  "returns counts that match the synthesized rows for a folder with every edge case",
  // Building and importing every case takes a few seconds, and Vitest's default timeout is 5 s.
  { timeout: 30_000 },
  async ({ databaseUrl }) => {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    onTestFinished(async () => {
      await pool.end();
    });
    const { files, rows } = synthesizedNights(listEdgeCaseNames("all"), 2);
    const { core, startThreads } = await folderImport(files);
    await new IngestModule(core, pool, startThreads).rebuilder.run({
      allowDroppedNights: false,
      lockTimeout: Temporal.Duration.from({ seconds: 1 }),
    });

    expect(await countDerived(pool, "derived")).toEqual(expectedCounts(rows));
  },
);
