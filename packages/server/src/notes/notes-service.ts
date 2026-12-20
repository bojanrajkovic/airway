// Adds, reads, lists, edits, deletes, and restores notes. docs/notes.md (Service) describes the
// rules.
import type { Note } from "@airway/contract/api/procedures";
import type { Author } from "@airway/contract/author";
import { nightOpens } from "@airway/contract/clock";
import type { AddNote, ListNotes, UpdateNote } from "@airway/contract/notes/api";
import { notes } from "@airway/contract/notes/schema";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import { and, desc, eq, isNull, lte, sql, type SQL } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { err, ok, ResultAsync, type Result } from "neverthrow";
import { DatabaseError } from "pg";
import type { Logger } from "../logger.ts";
import { inSpanAsync } from "../telemetry.ts";
import {
  ATTR_AIRWAY_CHANNEL,
  ATTR_AIRWAY_NOTES_COUNT,
  ATTR_AIRWAY_NOTE_CATEGORY,
  ATTR_AIRWAY_NOTE_ID,
} from "../attributes.ts";

/** Holds the fields of a note that `validateNote` checks. */
export type CheckedNote = Pick<
  Note,
  "firstNight" | "lastNight" | "datePrecision" | "startsAt" | "endsAt" | "category"
>;

export type NoteValidity =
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

  const opens = nightOpens(firstNight, zone);
  const closes = nightOpens((lastNight ?? firstNight).add({ days: 1 }), zone);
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

/**
 * `invalid` means the input broke a rule, and `message` states which one. `not_found`
 * means no note has the ID. `unavailable` means the database couldn't be reached or the statement
 * failed.
 */
export type NoteError =
  | { kind: "invalid"; reason: keyof typeof MESSAGES; message: string }
  | { kind: "not_found" }
  | { kind: "unavailable"; cause: unknown };

const invalid = (reason: keyof typeof MESSAGES): NoteError => ({
  kind: "invalid",
  reason,
  message: MESSAGES[reason],
});

// Extends a note's last night to the last day of its month or year, so a note for March overlaps
// every night in March.
const periodEnd = sql`(date_trunc(${notes.datePrecision}, coalesce(${notes.lastNight}, ${notes.firstNight})::timestamp)
  + ('1 ' || ${notes.datePrecision})::interval)::date - 1`;

export type StatementFailure = { cause: unknown; failure: object };

/**
 * Returns a failed statement's cause and the fields of it that are safe to log. Drizzle's message
 * and Postgres's `detail` both include the row's values, so the log omits them.
 */
export function describeFailure(error: unknown): StatementFailure {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  const failure =
    cause instanceof DatabaseError
      ? {
          name: cause.name,
          code: cause.code,
          constraint: cause.constraint,
          message: cause.message,
        }
      : { name: cause instanceof Error ? cause.name : typeof cause };

  return { cause, failure };
}

export type NotesOptions = { logger: Logger; timeZone: string; publicUrl: URL };

export class NotesService {
  private readonly log: Logger;
  private readonly zone: string;
  private readonly publicUrl: URL;

  constructor(
    private readonly db: NodePgDatabase,
    { logger, timeZone, publicUrl }: NotesOptions,
  ) {
    this.log = logger.child({ module: "notes" });
    this.zone = timeZone;
    this.publicUrl = publicUrl;
  }

  /** Returns the URL that opens the note in the web app. */
  link(id: number): string {
    return new URL(`/notes/${String(id)}`, this.publicUrl).href;
  }

  /**
   * Runs a statement. It maps a broken CHECK constraint that has an entry in `MESSAGES` to
   * `invalid`, and any other failure to `unavailable`.
   */
  private attempt<T>(work: Promise<T>): ResultAsync<T, NoteError> {
    return ResultAsync.fromPromise(work, (error): NoteError => {
      const { cause, failure } = describeFailure(error);

      if (
        cause instanceof DatabaseError &&
        cause.code === CHECK_VIOLATION &&
        isReason(cause.constraint)
      ) {
        this.log.info({ reason: cause.constraint }, "note refused");

        return invalid(cause.constraint);
      }

      this.log.error({ failure }, "notes statement failed");

      return { kind: "unavailable", cause };
    });
  }

  /** Returns the first row, or `not_found` when the statement returned no rows. */
  private readonly first = ([note]: Note[]): Result<Note, NoteError> => {
    if (note === undefined) {
      this.log.info("note not found");

      return err({ kind: "not_found" });
    }

    return ok(note);
  };

  private validate(note: CheckedNote, stored?: CheckedNote): Result<void, NoteError> {
    const validity = validateNote(note, this.zone, stored);
    if (validity.kind === "ok") {
      return ok();
    }

    this.log.info({ reason: validity.reason }, "note refused");

    return err(invalid(validity.reason));
  }

  /** Writes a note with `author` as its author. Postgres sets the ID and the creation time. */
  add(input: AddNote, author: Author): ResultAsync<Note, NoteError> {
    return inSpanAsync("notes.add", (span) => {
      span.setAttributes({
        [ATTR_AIRWAY_NOTE_CATEGORY]: input.category,
        [ATTR_AIRWAY_CHANNEL]: author.channel,
      });

      const note = {
        firstNight: input.firstNight,
        lastNight: input.lastNight ?? null,
        datePrecision: input.datePrecision ?? DatePrecision.Day,
        startsAt: input.startsAt ?? null,
        endsAt: input.endsAt ?? null,
        category: input.category,
      };

      return this.validate(note)
        .asyncAndThen(() =>
          this.attempt(
            this.db
              .insert(notes)
              .values({
                ...input,
                authorEmail: author.email,
                authorName: author.name,
                authorChannel: author.channel,
              })
              .returning(),
          ),
        )
        .andThen(this.first)
        .map((note) => {
          span.setAttribute(ATTR_AIRWAY_NOTE_ID, note.id);

          return note;
        });
    });
  }

  /** Returns the note with this ID. A deleted note has `deletedAt` set. */
  get(id: number): ResultAsync<Note, NoteError> {
    return inSpanAsync("notes.get", (span) => {
      span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

      return this.attempt(
        this.db
          .select()
          .from(notes)
          .where(eq(notes.id, id))
          .then((rows) => rows),
      ).andThen(this.first);
    });
  }

  /**
   * Returns the notes whose nights overlap `from` through `to`, ordered by first night, newest
   * first. It leaves out deleted notes. A note dated to a month or year overlaps every night in
   * that period.
   */
  list({ from, to, category }: ListNotes): ResultAsync<Note[], NoteError> {
    return inSpanAsync("notes.list", (span) =>
      this.attempt(
        this.db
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
          .orderBy(desc(notes.firstNight), desc(notes.id))
          .then((rows) => rows),
      ).map((found) => {
        span.setAttribute(ATTR_AIRWAY_NOTES_COUNT, found.length);

        return found;
      }),
    );
  }

  /**
   * Changes the fields that `patch` names and records `author` as the editor. It checks the note
   * as it will be after the change. It returns `not_found` for a deleted note until the note is
   * restored.
   */
  update({ id, ...patch }: UpdateNote, author: Author): ResultAsync<Note, NoteError> {
    return inSpanAsync("notes.update", (span) => {
      span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

      // The row lock makes a second edit of the same note wait, so each edit checks the fields that
      // the edit before it saved.
      const edit = this.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(notes)
          .where(and(eq(notes.id, id), isNull(notes.deletedAt)))
          .for("update");

        return await this.first(rows)
          .andThen((stored) => this.validate(merge(stored, patch), stored))
          .asyncAndThen(() =>
            ResultAsync.fromSafePromise(
              tx
                .update(notes)
                .set({
                  ...patch,
                  updatedAt: sql`now()`,
                  updatedByEmail: author.email,
                  updatedByName: author.name,
                })
                .where(eq(notes.id, id))
                .returning(),
            ),
          )
          .andThen(this.first);
      });

      return this.attempt(edit)
        .andThen((edited) => edited)
        .map((note) => {
          span.setAttribute(ATTR_AIRWAY_NOTE_CATEGORY, note.category);

          return note;
        });
    });
  }

  /** Marks the note deleted and returns it. A second call leaves `deleted_at` at the first time. */
  remove(id: number): ResultAsync<Note, NoteError> {
    return this.setDeleted("notes.remove", id, sql`coalesce(${notes.deletedAt}, now())`);
  }

  /** Sets `deleted_at` to null and returns the note. It returns a live note unchanged. */
  restore(id: number): ResultAsync<Note, NoteError> {
    return this.setDeleted("notes.restore", id, null);
  }

  private setDeleted(
    span: string,
    id: number,
    deletedAt: SQL | null,
  ): ResultAsync<Note, NoteError> {
    return inSpanAsync(span, (active) => {
      active.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

      return this.attempt(
        this.db.update(notes).set({ deletedAt }).where(eq(notes.id, id)).returning(),
      ).andThen(this.first);
    });
  }
}

/**
 * Returns the checked fields of `stored` after `patch`. A field that `patch` omits comes from
 * `stored`.
 */
function merge(stored: Note, patch: Omit<UpdateNote, "id">): CheckedNote {
  return {
    firstNight: patch.firstNight ?? stored.firstNight,
    lastNight: patch.lastNight === undefined ? stored.lastNight : patch.lastNight,
    datePrecision: patch.datePrecision ?? stored.datePrecision,
    startsAt: patch.startsAt === undefined ? stored.startsAt : patch.startsAt,
    endsAt: patch.endsAt === undefined ? stored.endsAt : patch.endsAt,
    category: patch.category ?? stored.category,
  };
}
