import pg from "pg";
import { expect, onTestFinished } from "vitest";
import type { DerivedRows } from "@airway/contract/derived/rows";
import { AhiOutcome, FileChecksum } from "@airway/contract/derived/values";
import { edgeCaseNames } from "@airway/synthetic/cases";
import { test } from "@airway/testing/postgres";
import { countDerived, type DerivedCounts } from "../../../src/ingest/tables/counts.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import { folderImport, synthesizedNights } from "../../support/cpap-folder.ts";

const tally = <T>(items: readonly T[], pick: (item: T) => string, value: string): number =>
  items.filter((item) => pick(item) === value).length;

/** Computes the counts that `countDerived` should return for tables holding `rows`. */
const expectedCounts = (rows: DerivedRows): DerivedCounts => ({
  nights: rows.nights.length,
  segments: rows.segments.length,
  sessions: rows.sessions.length,
  nightsMatchingExpectedSessions: rows.nights.filter(
    ({ sessions, expected_sessions }) => sessions === expected_sessions,
  ).length,
  eventsOutsideMaskOn: rows.nights.reduce(
    (sum, { events_outside_mask_on }) => sum + events_outside_mask_on,
    0,
  ),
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
    const { files, rows } = synthesizedNights(edgeCaseNames("all"), 2);
    const { core, nightPool } = await folderImport(files);
    (
      await new IngestModule(core, pool, nightPool).rebuilder.run({
        allowDroppedNights: false,
        lockTimeout: Temporal.Duration.from({ seconds: 1 }),
      })
    )._unsafeUnwrap();

    expect((await countDerived(pool, "derived"))._unsafeUnwrap()).toEqual(expectedCounts(rows));
  },
);
