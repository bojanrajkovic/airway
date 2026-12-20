// Counts what a rebuild produced, for the rebuild command.
import { err, ok, type ResultAsync } from "neverthrow";
import { z } from "zod";
import type { DerivedSchema } from "@airway/contract/derived/ddl";
import { AhiOutcome, FileChecksum } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import { query, type Queryable, type QueryError } from "../../db/query.ts";

const Counts = z.object({
  nights: z.number(),
  segments: z.number(),
  sessions: z.number(),
  /** Counts the nights whose session count equals half of STR.edf's `MaskEvents`. */
  nightsMatchingExpectedSessions: z.number(),
  /** Sums `events_outside_mask_on` over every night. */
  eventsOutsideMaskOn: z.number(),
  nightsByAhiCheck: z.record(z.enum(AhiOutcome), z.number()),
  filesByChecksum: z.record(z.enum(FileChecksum), z.number()),
  /** Counts the files with at least one record whose Crc16 doesn't match. */
  filesWithBadRecords: z.number(),
});

/** Lists the counts that `countDerived` returns for one derived schema. */
export type DerivedCounts = z.infer<typeof Counts>;

// Builds a JSON object with one count per enum value, so a value with no rows counts as 0. The
// values come from the contract's enums, so they're safe to put in the SQL.
const countsBy = (column: string, values: readonly string[]): string =>
  `jsonb_build_object(${values
    .map((value) => `'${value}', count(*) filter (where ${column} = '${value}')`)
    .join(", ")})`;

/** Counts the rows in `schema`'s tables in one query. */
export function countDerived(
  client: Queryable,
  schema: DerivedSchema,
): ResultAsync<DerivedCounts, QueryError> {
  return query(
    client,
    `select
       (select count(*)::int from ${schema}.nights) as "nights",
       (select count(*)::int from ${schema}.segments) as "segments",
       (select count(*)::int from ${schema}.sessions) as "sessions",
       (select count(*)::int from ${schema}.nights where sessions = expected_sessions)
         as "nightsMatchingExpectedSessions",
       (select coalesce(sum(events_outside_mask_on), 0)::int from ${schema}.nights)
         as "eventsOutsideMaskOn",
       (select ${countsBy("ahi_check", valuesOf(AhiOutcome))} from ${schema}.nights)
         as "nightsByAhiCheck",
       (select ${countsBy("checksum", valuesOf(FileChecksum))} from ${schema}.files)
         as "filesByChecksum",
       (select count(*)::int from ${schema}.files where bad_records > 0) as "filesWithBadRecords"`,
  ).andThen(({ rows }) => {
    const parsed = Counts.safeParse(rows[0]);

    return parsed.success
      ? ok(parsed.data)
      : err({ kind: "query_failed" as const, cause: parsed.error });
  });
}
