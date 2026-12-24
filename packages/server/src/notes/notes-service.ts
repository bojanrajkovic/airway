// Adds, reads, lists, edits, deletes, and restores notes. docs/notes.md (Checks) describes the
// checks on a note.
import type { Note, NoteVersion, NoteVersions } from "@airway/contract/api/procedures";
import type { Author } from "@airway/contract/author";
import { getNightStart } from "@airway/contract/clock";
import type { AddNote, ListNotes, UpdateNote } from "@airway/contract/notes/inputs";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import { and, desc, eq, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DatabaseError } from "pg";
import {
  ATTR_AIRWAY_CHANNEL,
  ATTR_AIRWAY_NOTES_COUNT,
  ATTR_AIRWAY_NOTE_CATEGORY,
  ATTR_AIRWAY_NOTE_ID,
  ATTR_AIRWAY_NOTE_VERSIONS_COUNT,
} from "../attributes.ts";
import { unwrapDriverError } from "../db/failure.ts";
import type { Logger } from "../logger.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";
import { notes, noteVersions, StoredNote } from "./schema.ts";

/** Holds the fields of a note that `validateNote` checks. */
type CheckedNote = Pick<
  Note,
  "firstNight" | "lastNight" | "datePrecision" | "startsAt" | "endsAt" | "category"
>;

type NoteValidity =
  | { kind: "ok" }
  | { kind: "invalid"; reason: "time_range_outside_nights" | "finding_read_only" };

const CHECKED_FIELDS = [
  "firstNight",
  "lastNight",
  "datePrecision",
  "startsAt",
  "endsAt",
  "category",
] as const;

/**
 * Checks a note before it's written. For an edit, `stored` is the note as it was.
 *
 * - A finding note is read-only except for its body. Its nights and category come from its
 *   finding.
 * - A time range must fall inside the note's nights. A night runs from noon to noon on the CPAP's
 *   clock, which keeps `zone`'s winter offset all year. The range can start at noon on the
 *   first night and end at noon on the day after the last night.
 *
 * Only a note dated to the day can have a time range. A table constraint refuses a time
 * range on a note with any other precision, so this check skips the range for those notes.
 */
export function validateNote(
  { firstNight, lastNight, datePrecision, startsAt, endsAt, category }: CheckedNote,
  zone: string,
  stored?: CheckedNote,
): NoteValidity {
  const note = { firstNight, lastNight, datePrecision, startsAt, endsAt, category };
  if (
    stored?.category === NoteCategory.Finding &&
    // Temporal values compare by their text.
    CHECKED_FIELDS.some((field) => String(note[field]) !== String(stored[field]))
  ) {
    return { kind: "invalid", reason: "finding_read_only" };
  }

  if (datePrecision !== DatePrecision.Day || startsAt === null || endsAt === null) {
    return { kind: "ok" };
  }

  const opens = getNightStart(firstNight, zone);
  const closes = getNightStart((lastNight ?? firstNight).add({ days: 1 }), zone);
  const inside =
    Temporal.Instant.compare(startsAt, opens) >= 0 && Temporal.Instant.compare(endsAt, closes) <= 0;

  return inside ? { kind: "ok" } : { kind: "invalid", reason: "time_range_outside_nights" };
}

// Maps each rule that a person's input can break to the message that the service returns for it.
// The first three are CHECK constraints on `notes.notes`.
const MESSAGES = {
  notes_dates_match_precision:
    "A note dated to the month starts on the 1st, and a note dated to the year starts on 1 January.",
  notes_last_night_order: "The last night must be on or after the first night.",
  notes_time_range:
    "A time range needs a start and a later end, and only a note dated to the day can have one.",
  time_range_outside_nights: "The time range must fall inside the note's nights.",
  finding_read_only: "A finding note is read-only except for its body.",
};

const CHECK_VIOLATION = "23514";
const isReason = (name: string | undefined): name is keyof typeof MESSAGES =>
  name !== undefined && name in MESSAGES;

/** `add`, `update`, `remove`, and `restore` return this. `note` is the note as stored. */
export type NoteSaved = { kind: "saved"; note: Note };

/** `get` returns this when a note has the ID. */
export type NoteFound = { kind: "found"; note: Note };

/** `listVersions` returns this when a note has the ID. */
export type NoteVersionsFound = { kind: "found"; versions: NoteVersions };

/** Reports that no note has the ID, or that the ID passed to `update` is a deleted note's. */
export type NoteMissing = { kind: "not_found" };

/** Reports that someone edited the note after the caller loaded it. */
export type NoteConflict = { kind: "conflict" };

/** Reports that the input broke a rule. `message` tells the person which one. */
export type NoteRefused = { kind: "invalid"; reason: keyof typeof MESSAGES; message: string };

// Extends a note's last night to the last day of its month or year, so a note for March overlaps
// every night in March.
const periodEnd = sql`(date_trunc(${notes.datePrecision}, coalesce(${notes.lastNight}, ${notes.firstNight})::timestamp)
  + ('1 ' || ${notes.datePrecision})::interval)::date - 1`;

/** Returns the row to insert for `note`, with the three author columns set from `author`. */
export const toNoteRow = (
  note: Omit<typeof notes.$inferInsert, "authorEmail" | "authorName" | "authorChannel">,
  author: Author,
): typeof notes.$inferInsert => ({
  ...note,
  authorEmail: author.email,
  authorName: author.name,
  authorChannel: author.channel,
});

export class NotesService {
  private readonly log: Logger;

  constructor(
    private readonly db: NodePgDatabase,
    private readonly zone: string,
    private readonly publicUrl: URL,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "NotesService" });
  }

  /** Returns the URL that opens the note in the web app. */
  buildLink(id: number): string {
    return new URL(`/notes/${String(id)}`, this.publicUrl).href;
  }

  /** Logs the rule that the input broke, and returns `invalid` with that rule's message. */
  private refuse(reason: keyof typeof MESSAGES): NoteRefused {
    this.log.info({ reason }, "note refused");

    return { kind: "invalid", reason, message: MESSAGES[reason] };
  }

  /**
   * Returns `invalid` when `error` comes from a CHECK constraint that has an entry in `MESSAGES`.
   * Rethrows any other error.
   */
  private refuseOrRethrow(error: unknown): NoteRefused {
    const cause = unwrapDriverError(error);

    if (
      cause instanceof DatabaseError &&
      cause.code === CHECK_VIOLATION &&
      isReason(cause.constraint)
    ) {
      return this.refuse(cause.constraint);
    }

    throw error;
  }

  /** Logs that the note wasn't found, and returns `not_found`. */
  private reportMissing(): NoteMissing {
    this.log.info("note not found");

    return { kind: "not_found" };
  }

  /** Writes a note with `author` as its author. Postgres sets the ID and the creation time. */
  @Traced()
  async add(input: AddNote, author: Author): Promise<NoteSaved | NoteRefused> {
    const span = getCurrentSpan();
    span.setAttributes({
      [ATTR_AIRWAY_NOTE_CATEGORY]: input.category,
      [ATTR_AIRWAY_CHANNEL]: author.channel,
    });

    const validity = validateNote(
      {
        firstNight: input.firstNight,
        lastNight: input.lastNight ?? null,
        datePrecision: input.datePrecision ?? DatePrecision.Day,
        startsAt: input.startsAt ?? null,
        endsAt: input.endsAt ?? null,
        category: input.category,
      },
      this.zone,
    );
    if (validity.kind === "invalid") {
      return this.refuse(validity.reason);
    }

    let rows: Note[];
    try {
      rows = await this.db.insert(notes).values(toNoteRow(input, author)).returning();
    } catch (error) {
      return this.refuseOrRethrow(error);
    }

    const [note] = rows;
    if (note === undefined) {
      throw new Error("the note insert returned no row");
    }

    span.setAttribute(ATTR_AIRWAY_NOTE_ID, note.id);

    return { kind: "saved", note };
  }

  /** Returns the note with this ID. A deleted note has `deletedAt` set. */
  @Traced()
  async get(id: number): Promise<NoteFound | NoteMissing> {
    getCurrentSpan().setAttribute(ATTR_AIRWAY_NOTE_ID, id);

    const [note] = await this.db.select().from(notes).where(eq(notes.id, id));

    return note === undefined ? this.reportMissing() : { kind: "found", note };
  }

  /** Returns every version of a note, newest first. It returns a deleted note's versions too. */
  @Traced()
  async listVersions(id: number): Promise<NoteVersionsFound | NoteMissing> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

    // Reads the note and its versions in one statement. With two statements, an edit that commits
    // between them could make the result omit or repeat a version.
    const rows = await this.db
      .select({ note: notes, versionId: noteVersions.id, stored: noteVersions.note })
      .from(notes)
      .leftJoin(noteVersions, eq(noteVersions.noteId, notes.id))
      .where(eq(notes.id, id))
      .orderBy(desc(noteVersions.id));
    const [first] = rows;
    if (first === undefined) {
      return this.reportMissing();
    }

    const versions: NoteVersions = [
      toVersion(null, first.note),
      ...rows.flatMap(({ versionId, stored }) =>
        versionId === null ? [] : [toVersion(versionId, StoredNote.parse(stored))],
      ),
    ];

    span.setAttribute(ATTR_AIRWAY_NOTE_VERSIONS_COUNT, versions.length);

    return { kind: "found", versions };
  }

  /**
   * Returns the notes whose nights overlap `from` through `to`, ordered by first night, newest
   * first. It leaves out deleted notes. A note dated to a month or year overlaps every night in
   * that period.
   */
  @Traced()
  async list({ from, to, category }: ListNotes): Promise<Note[]> {
    const found = await this.db
      .select()
      .from(notes)
      .where(
        and(
          isNull(notes.deletedAt),
          category === undefined ? undefined : eq(notes.category, category),
          from === undefined ? undefined : sql`${periodEnd} >= ${from.toString()}::date`,
          to === undefined ? undefined : lte(notes.firstNight, to),
        ),
      )
      .orderBy(desc(notes.firstNight), desc(notes.id));

    getCurrentSpan().setAttribute(ATTR_AIRWAY_NOTES_COUNT, found.length);

    return found;
  }

  /**
   * Changes the fields that `patch` names and records `author` as the editor. It checks the note
   * as it will be after the change. It returns `not_found` for a deleted note until the note is
   * restored, and `conflict` when the stored `updatedAt` isn't `loadedUpdatedAt`. Before it
   * saves the change, it copies the stored row to `note_versions`.
   */
  @Traced()
  async update(
    { id, loadedUpdatedAt, ...patch }: UpdateNote,
    author: Author,
  ): Promise<NoteSaved | NoteRefused | NoteMissing | NoteConflict> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

    let outcome: NoteSaved | NoteRefused | NoteMissing | NoteConflict;
    try {
      // The row lock makes a second edit of the same note wait, so each edit checks the `updatedAt`
      // that the edit before it saved.
      outcome = await this.db.transaction(async (tx) => {
        const [stored] = await tx
          .select()
          .from(notes)
          .where(and(eq(notes.id, id), isNull(notes.deletedAt)))
          .for("update");
        if (stored === undefined) {
          return this.reportMissing();
        }

        // `!==` compares Temporal objects by identity, so this compares their text.
        if (String(stored.updatedAt) !== String(loadedUpdatedAt)) {
          this.log.info("edit rejected because the note changed after the caller loaded it");

          return { kind: "conflict" };
        }

        const validity = validateNote(applyPatch(stored, patch), this.zone, stored);
        if (validity.kind === "invalid") {
          return this.refuse(validity.reason);
        }

        await tx.insert(noteVersions).values({ noteId: id, note: stored });

        const [note] = await tx
          .update(notes)
          .set({
            ...patch,
            updatedAt: sql`now()`,
            updatedByEmail: author.email,
            updatedByName: author.name,
            updatedByChannel: author.channel,
          })
          .where(eq(notes.id, id))
          .returning();

        return note === undefined ? this.reportMissing() : { kind: "saved", note };
      });
    } catch (error) {
      return this.refuseOrRethrow(error);
    }

    if (outcome.kind === "saved") {
      span.setAttribute(ATTR_AIRWAY_NOTE_CATEGORY, outcome.note.category);
    }

    return outcome;
  }

  /** Marks the note deleted and returns it. A second call leaves `deleted_at` at the first time. */
  @Traced()
  async remove(id: number): Promise<NoteSaved | NoteMissing> {
    return await this.setDeleted(id, sql`coalesce(${notes.deletedAt}, now())`);
  }

  /** Sets `deleted_at` to null and returns the note. It returns a live note unchanged. */
  @Traced()
  async restore(id: number): Promise<NoteSaved | NoteMissing> {
    return await this.setDeleted(id, null);
  }

  /** Sets the note's `deleted_at`, returns the note, and records its ID on the caller's span. */
  private async setDeleted(id: number, deletedAt: SQL | null): Promise<NoteSaved | NoteMissing> {
    getCurrentSpan().setAttribute(ATTR_AIRWAY_NOTE_ID, id);

    const [note] = await this.db
      .update(notes)
      .set({ deletedAt })
      .where(eq(notes.id, id))
      .returning();

    return note === undefined ? this.reportMissing() : { kind: "saved", note };
  }
}

/**
 * Builds a version from `note`. `savedBy` is the note's last editor, or the note's author when nobody
 * had edited the note.
 */
function toVersion(versionId: number | null, note: Note): NoteVersion {
  const { updatedAt, updatedByEmail, updatedByName, updatedByChannel } = note;
  if (
    updatedAt === null ||
    updatedByEmail === null ||
    updatedByName === null ||
    updatedByChannel === null
  ) {
    const savedBy = {
      email: note.authorEmail,
      name: note.authorName,
      channel: note.authorChannel,
    };

    return { versionId, savedBy, savedAt: note.createdAt, note };
  }

  const savedBy = { email: updatedByEmail, name: updatedByName, channel: updatedByChannel };

  return { versionId, savedBy, savedAt: updatedAt, note };
}

/**
 * Returns the checked fields of `stored` after `patch`. A field that `patch` omits comes from
 * `stored`.
 */
function applyPatch(stored: Note, patch: Omit<UpdateNote, "id" | "loadedUpdatedAt">): CheckedNote {
  return {
    firstNight: patch.firstNight ?? stored.firstNight,
    lastNight: patch.lastNight === undefined ? stored.lastNight : patch.lastNight,
    datePrecision: patch.datePrecision ?? stored.datePrecision,
    startsAt: patch.startsAt === undefined ? stored.startsAt : patch.startsAt,
    endsAt: patch.endsAt === undefined ? stored.endsAt : patch.endsAt,
    category: patch.category ?? stored.category,
  };
}
