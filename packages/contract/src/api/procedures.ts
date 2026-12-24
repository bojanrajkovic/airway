import { z } from "zod";
import type { Author, Channel } from "../author.ts";
import { Instant, PlainDate } from "../dates.ts";
import { ShortCode } from "../notes/inputs.ts";
import type { DatePrecision, NoteCategory } from "../notes/values.ts";
import type { ShortLinkTarget } from "../query/short-code.ts";
import { granularityOf, querySpec } from "../query/spec.ts";
import { DATASETS } from "../registry/datasets.ts";
import { Granularity } from "../registry/define.ts";
import type { AgentResult } from "./agent.ts";
import type { Cell, ResultColumn } from "./query.ts";

// Accepts every type in `Cell`, so a client can send a group's breakdown values back unchanged.
const cell = z.union([
  z.number(),
  z.string(),
  z.boolean(),
  Instant,
  PlainDate,
  z.instanceof(Temporal.PlainDateTime),
  z.instanceof(Temporal.PlainTime),
  z.null(),
]);

// A bucket of these steps starts at a date. A bucket of any shorter step starts at an instant.
const DATE_STEPS: readonly Granularity[] = [Granularity.Night, Granularity.Week, Granularity.Month];

/** Returns whether `bucket` has the type that the spec's series uses for a bucket's start. */
function doesBucketFit({
  spec,
  bucket,
}: {
  spec: z.output<typeof querySpec>;
  bucket?: unknown;
}): boolean {
  if (bucket === undefined) {
    return true;
  }

  const dataset = DATASETS.find(({ name }) => name === spec.dataset);
  const step = dataset === undefined ? undefined : granularityOf(dataset, spec);

  return step !== undefined && bucket instanceof Temporal.PlainDate === DATE_STEPS.includes(step);
}

/**
 * `query.rows` takes the group that a user clicked in a query's results table, or the group and
 * the bucket that they clicked in its chart.
 */
export const BucketSelection = z
  .strictObject({
    spec: querySpec,
    /**
     * `bucket` matches the `bucket` value of the series row that the user clicked. It's an instant
     * for a step shorter than a night, and a date for any other step. Without a bucket, the rows
     * come from the group's whole night range.
     */
    bucket: z.union([Instant, PlainDate]).optional(),
    /**
     * `breakdowns` contains the group's value for each breakdown, in the order that the query
     * lists its breakdowns.
     */
    breakdowns: z.array(cell),
  })
  .refine(({ spec, breakdowns }) => breakdowns.length === spec.breakdowns.length, {
    path: ["breakdowns"],
    error: "expected one value for each of the query's breakdowns",
  })
  .refine(doesBucketFit, {
    path: ["bucket"],
    error:
      "expected an instant for a step shorter than a night, a date for night, week, or month, and no bucket for a query with no granularity",
  });
export type BucketSelection = z.infer<typeof BucketSelection>;

/**
 * Parses the text of one SQL statement. It trims the text and turns CRLF line endings into LF, so
 * a statement's short code is the same for either line ending.
 */
export const SqlText = z
  .string()
  .trim()
  .overwrite((text) => text.replaceAll("\r\n", "\n"))
  .min(1);

/** `sql.run` takes one read-only SQL statement. */
export const SqlStatement = z.strictObject({ sql: SqlText });

/** `links.resolve` takes a link's short code. */
export const LinkCode = z.strictObject({ code: ShortCode });

/**
 * `query.run` returns these links with its result. `link` is null when the explorer link would be
 * too long to use.
 */
export type RunLinks = { link: string | null; shortLink: string };

/** `query.rows` returns up to 100 of a group's rows, oldest first and in display units. */
export type BucketRows = {
  /** Lists the dataset's columns, in the order of each row's `values`. */
  columns: ResultColumn[];
  /**
   * The web app opens the waveform viewer at a clicked row's `night` and `ts`. A row of the
   * `nights` dataset covers a whole night, so its `ts` is null.
   */
  rows: { ts: Temporal.Instant | null; night: Temporal.PlainDate; values: Cell[] }[];
  truncated: boolean;
};

/**
 * Describes a note as the server sends it. When `lastNight` is null, the note covers only
 * `firstNight`, or only the month or year that starts on `firstNight`. `updatedAt`,
 * `updatedByEmail`, `updatedByName`, and `updatedByChannel` are null until someone edits the note.
 */
export type Note = {
  id: number;
  firstNight: Temporal.PlainDate;
  lastNight: Temporal.PlainDate | null;
  datePrecision: DatePrecision;
  startsAt: Temporal.Instant | null;
  endsAt: Temporal.Instant | null;
  category: NoteCategory;
  body: string;
  authorEmail: string;
  authorName: string;
  authorChannel: Channel;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant | null;
  updatedByEmail: string | null;
  updatedByName: string | null;
  updatedByChannel: Channel | null;
  deletedAt: Temporal.Instant | null;
};

/**
 * Describes one version of a note. `note` is the full note as it was in that version. `savedBy` is
 * the person or agent who wrote the version, and `savedAt` is when they saved it. `versionId` is null
 * for the current version.
 */
export type NoteVersion = {
  versionId: number | null;
  savedBy: Author;
  savedAt: Temporal.Instant;
  note: Note;
};

/** `notes.versions` returns these, newest first. The first one is the current version. */
export type NoteVersions = [NoteVersion, ...NoteVersion[]];

/**
 * Resolves to the table that a snapshot stores. `columns` has the key, label, kind, and unit of
 * each column, the same fields as a column of a builder result, so a page can format a snapshot's
 * values the way it formats a builder result's values. For a query with a step, the first column
 * has the key `bucket`. The rows are cut at the limits of an agent result. A date or a time in a
 * row is ISO 8601 text.
 */
export type SnapshotResult = Pick<AgentResult, "rows" | "truncated"> & { columns: ResultColumn[] };

/** Describes a finding's result, computed from the derived tables of one `derived_version`. */
export type Snapshot = { derivedVersion: number; ranAt: Temporal.Instant; result: SnapshotResult };

/**
 * `findings.get` returns a note, its short code, and its snapshots, sorted from the newest
 * `derived_version` to the oldest. `save` writes a finding with its first snapshot, so `snapshots`
 * is never empty.
 */
export type Finding = { note: Note; shortCode: string; snapshots: [Snapshot, ...Snapshot[]] };

/** Describes one run in the history and the query that the run executed. */
export type HistoryEntryView = {
  id: number;
  shortCode: string;
  target: ShortLinkTarget;
  author: Author;
  ranAt: Temporal.Instant;
  rowCount: number;
  truncated: boolean;
};

/**
 * `history.list` returns one page of entries, newest first. Pass `before` to `history.list` to
 * fetch the next page. `before` is null on the last page.
 */
export type HistoryPage = { entries: HistoryEntryView[]; before: number | null };
