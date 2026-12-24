import type { Note, SnapshotResult } from "@airway/contract/api/procedures";
import { Channel } from "@airway/contract/author";
import { InstantString, PlainDateString } from "@airway/contract/dates";
import { valuesOf } from "@airway/contract/enum";
import {
  DatePrecision,
  MAX_BODY_LENGTH,
  NoteCategory,
  ShortLinkKind,
} from "@airway/contract/notes/values";
import type { QuerySpecInput } from "@airway/contract/query/spec";
import { sql, type Column, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { z } from "zod";
import { instant, plainDate } from "./columns.ts";

// Callers pass only our own constants, so `oneOf` writes the values into the DDL as literals.
const oneOf = (column: Column, values: readonly string[]): SQL =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;

/**
 * Returns the columns that record who made a request and through which channel, for `notes` and
 * `query_history`. `createAuthorColumns` is a function because each table needs its own column
 * builders.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- drizzle infers these columns' types; writing them out would repeat them
const createAuthorColumns = () => ({
  authorEmail: text("author_email").notNull(),
  authorName: text("author_name").notNull(),
  authorChannel: text("author_channel", { enum: valuesOf(Channel) }).notNull(),
});

// drizzle-kit reads this export. Without it, the next generated migration drops the schema.
export const notesSchema = pgSchema("notes");

/**
 * Each row is a note about one or more nights. Deleting a note only sets `deletedAt` and keeps the
 * row, so a delete can be undone.
 */
export const notes = notesSchema.table(
  "notes",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    firstNight: plainDate("first_night").notNull(),
    lastNight: plainDate("last_night"),
    datePrecision: text("date_precision", { enum: valuesOf(DatePrecision) })
      .notNull()
      .default(DatePrecision.Day),
    startsAt: instant("starts_at"),
    endsAt: instant("ends_at"),
    category: text("category", { enum: valuesOf(NoteCategory) }).notNull(),
    body: text("body").notNull(),
    ...createAuthorColumns(),
    createdAt: instant("created_at")
      .notNull()
      .default(sql`now()`),
    updatedAt: instant("updated_at"),
    updatedByEmail: text("updated_by_email"),
    updatedByName: text("updated_by_name"),
    updatedByChannel: text("updated_by_channel", { enum: valuesOf(Channel) }),
    deletedAt: instant("deleted_at"),
  },
  (table) => [
    // The findings foreign key points at (id, category), so a finding can reference only a
    // finding note.
    unique("notes_id_category").on(table.id, table.category),
    check("notes_category", oneOf(table.category, valuesOf(NoteCategory))),
    check("notes_author_channel", oneOf(table.authorChannel, valuesOf(Channel))),
    check("notes_updated_by_channel", oneOf(table.updatedByChannel, valuesOf(Channel))),
    check("notes_date_precision", oneOf(table.datePrecision, valuesOf(DatePrecision))),
    // Each night must be the first day of its period, such as the 1st for `month`, so that sorting
    // and range filters work.
    check(
      "notes_dates_match_precision",
      sql`${table.firstNight} = date_trunc(${table.datePrecision}, ${table.firstNight}::timestamp)::date
        and (${table.lastNight} is null
          or ${table.lastNight} = date_trunc(${table.datePrecision}, ${table.lastNight}::timestamp)::date)`,
    ),
    check("notes_last_night_order", sql`${table.lastNight} >= ${table.firstNight}`),
    // A time range needs a start and a later end, and only a note with day precision can have a
    // time range.
    check(
      "notes_time_range",
      sql`(${table.startsAt} is null and ${table.endsAt} is null)
        or (${table.startsAt} is not null and ${table.endsAt} is not null
          and ${table.startsAt} < ${table.endsAt} and ${table.datePrecision} = 'day')`,
    ),
    // A body contains a non-whitespace character and is at most `MAX_BODY_LENGTH` characters long.
    check(
      "notes_body_length",
      sql`${table.body} ~ '[^[:space:]]'
        and char_length(${table.body}) <= ${sql.raw(String(MAX_BODY_LENGTH))}`,
    ),
    check(
      "notes_updated_together",
      sql`(${table.updatedAt} is null) = (${table.updatedByEmail} is null)
        and (${table.updatedAt} is null) = (${table.updatedByName} is null)
        and (${table.updatedAt} is null) = (${table.updatedByChannel} is null)`,
    ),
  ],
);

/**
 * Stores a copy of a note from before each edit. `note` contains the full `notes` row, including
 * the author and the last editor of that version. `replacedAt` equals the `updatedAt` that the
 * edit set.
 */
export const noteVersions = notesSchema.table("note_versions", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  noteId: bigint("note_id", { mode: "number" })
    .notNull()
    .references(() => notes.id),
  replacedAt: instant("replaced_at")
    .notNull()
    .default(sql`now()`),
  note: jsonb("note").notNull(),
});

/**
 * Parses the JSON in `note_versions.note`. When you add a column to `notes`, give the new
 * field a default here, because older versions don't have that field.
 */
export const StoredNote: z.ZodType<Note> = z.object({
  id: z.number(),
  firstNight: PlainDateString,
  lastNight: PlainDateString.nullable(),
  datePrecision: z.enum(DatePrecision),
  startsAt: InstantString.nullable(),
  endsAt: InstantString.nullable(),
  category: z.enum(NoteCategory),
  body: z.string(),
  authorEmail: z.string(),
  authorName: z.string(),
  authorChannel: z.enum(Channel),
  createdAt: InstantString,
  updatedAt: InstantString.nullable(),
  updatedByEmail: z.string().nullable(),
  updatedByName: z.string().nullable(),
  updatedByChannel: z.enum(Channel).nullable(),
  deletedAt: InstantString.nullable(),
});

/**
 * Stores every builder query and SQL statement that someone has linked to, keyed by short code. A
 * `spec` row stores a canonical spec, and a `sql` row stores SQL text.
 */
export const shortLinks = notesSchema.table(
  "short_links",
  {
    code: text("code").primaryKey(),
    kind: text("kind", { enum: valuesOf(ShortLinkKind) }).notNull(),
    spec: jsonb("spec").$type<QuerySpecInput>(),
    sql: text("sql"),
    createdAt: instant("created_at")
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    check(
      "short_links_content_matches_kind",
      sql`(${table.kind} = 'spec' and ${table.spec} is not null and ${table.sql} is null)
        or (${table.kind} = 'sql' and ${table.sql} is not null and ${table.spec} is null)`,
    ),
  ],
);

/**
 * Links each finding note to the short link for its query. `category` is always `finding`. The
 * column exists so the foreign key can require a note in the `finding` category.
 */
export const findings = notesSchema.table(
  "findings",
  {
    noteId: bigint("note_id", { mode: "number" }).primaryKey(),
    category: text("category", { enum: [NoteCategory.Finding] })
      .notNull()
      .default(NoteCategory.Finding),
    shortCode: text("short_code")
      .notNull()
      .references(() => shortLinks.code),
  },
  (table) => [
    check("findings_category", sql`${table.category} = 'finding'`),
    foreignKey({
      name: "findings_note",
      columns: [table.noteId, table.category],
      foreignColumns: [notes.id, notes.category],
    }),
  ],
);

/**
 * Each row stores a finding's result under one `derived_version`. A finding keeps one row
 * per version, so the results of two versions can be compared.
 */
export const findingSnapshots = notesSchema.table(
  "finding_snapshots",
  {
    noteId: bigint("note_id", { mode: "number" })
      .notNull()
      .references(() => findings.noteId),
    derivedVersion: integer("derived_version").notNull(),
    ranAt: instant("ran_at").notNull(),
    result: jsonb("result").$type<SnapshotResult>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.noteId, table.derivedVersion] })],
);

/**
 * Records every query that someone runs by clicking Run in the explorer, opening a link, or calling
 * an MCP tool. The rows stay forever.
 */
export const queryHistory = notesSchema.table(
  "query_history",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    shortCode: text("short_code")
      .notNull()
      .references(() => shortLinks.code),
    ...createAuthorColumns(),
    ranAt: instant("ran_at")
      .notNull()
      .default(sql`now()`),
    rowCount: integer("row_count").notNull(),
    truncated: boolean("truncated").notNull(),
  },
  (table) => [
    check("query_history_author_channel", oneOf(table.authorChannel, valuesOf(Channel))),
    check("query_history_row_count", sql`${table.rowCount} >= 0`),
  ],
);
