import { Channel, type Author } from "@airway/contract/author";
import type { Note } from "@airway/contract/api/procedures";
import type { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision, MAX_BODY_LENGTH, NoteCategory } from "@airway/contract/notes/values";
import { test } from "@airway/testing/postgres";
import { DrizzleQueryError } from "drizzle-orm/errors";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { pino } from "pino";
import { describe, expect } from "vitest";
import {
  NotesService,
  type NoteConflict,
  type NoteFound,
  type NoteMissing,
  type NoteRefused,
  type NoteSaved,
} from "../../src/notes/notes-service.ts";
import { notes as notesTable, noteVersions } from "../../src/notes/schema.ts";
import { notesDb } from "../support/notes.ts";

const SAM: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Web };
const ALEX: Author = { email: "alex@example.test", name: "Alex Kim", channel: Channel.Web };
const AGENT: Author = { ...SAM, channel: Channel.Mcp };
const night = (date: string): Temporal.PlainDate => Temporal.PlainDate.from(date);

const NOTE: AddNote = {
  firstNight: night("2030-03-14"),
  category: NoteCategory.Equipment,
  body: "Switched to the nasal mask.",
};

async function notesOn(databaseUrl: string): Promise<NotesService> {
  const { notes } = await harness(databaseUrl);

  return notes;
}

/** Returns the note as `note_versions` stores it, with its dates and times as text. */
const toJson = (note: Note): unknown => JSON.parse(JSON.stringify(note));

/** Returns the outcome's note. An outcome without a note fails the test. */
function noteOf(outcome: NoteSaved | NoteFound | NoteRefused | NoteMissing | NoteConflict): Note {
  if (!("note" in outcome)) {
    throw new Error(`expected a note, got ${outcome.kind}`);
  }

  return outcome.note;
}

type Harness = { notes: NotesService; db: NodePgDatabase };

async function harness(databaseUrl: string): Promise<Harness> {
  const { db } = (await notesDb(databaseUrl)).write;
  const logger = pino({ level: "silent" });

  return {
    notes: new NotesService(db, "America/New_York", new URL("https://airway.example.test"), logger),
    db,
  };
}

describe("NotesService.add", () => {
  test("stores the note with its author and returns it", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    const added = noteOf(await notes.add(NOTE, SAM));

    expect(added).toMatchObject({
      ...NOTE,
      lastNight: null,
      datePrecision: DatePrecision.Day,
      authorEmail: SAM.email,
      authorName: SAM.name,
      authorChannel: Channel.Web,
      updatedAt: null,
      deletedAt: null,
    });
    expect(noteOf(await notes.get(added.id))).toEqual(added);
  });

  test("refuses a time range outside the note's nights", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const input = {
      ...NOTE,
      startsAt: Temporal.Instant.from("2030-03-16T02:00:00Z"),
      endsAt: Temporal.Instant.from("2030-03-16T03:00:00Z"),
    };

    expect(await notes.add(input, SAM)).toMatchObject({
      kind: "invalid",
      reason: "time_range_outside_nights",
    });
    expect(await notes.list({})).toEqual([]);
  });

  test.for([
    [
      "a month note that starts mid-month",
      { datePrecision: DatePrecision.Month },
      "notes_dates_match_precision",
    ],
    ["a last night before the first", { lastNight: night("2030-03-13") }, "notes_last_night_order"],
    [
      "a time range on a month note",
      {
        firstNight: night("2030-03-01"),
        datePrecision: DatePrecision.Month,
        startsAt: Temporal.Instant.from("2030-03-15T02:00:00Z"),
        endsAt: Temporal.Instant.from("2030-03-15T03:00:00Z"),
      },
      "notes_time_range",
    ],
  ] as const)("refuses %s as invalid input", async ([, fields, reason], { databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    const outcome = await notes.add({ ...NOTE, ...fields }, SAM);

    expect(outcome).toMatchObject({ kind: "invalid", reason });
  });

  test("throws the database's error when a write breaks a constraint that has no message", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    // The input schema refuses a body this long, so the service receives one only through a bug.
    const body = "a".repeat(MAX_BODY_LENGTH + 1);

    const adding = notes.add({ ...NOTE, body }, SAM);

    await expect(adding).rejects.toThrow(DrizzleQueryError);
    await expect(adding).rejects.toMatchObject({ cause: { constraint: "notes_body_length" } });
  });
});

describe("NotesService.get", () => {
  test("returns not_found for an unknown ID", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    expect(await notes.get(404)).toEqual({ kind: "not_found" });
  });
});

describe("NotesService.list", () => {
  test("returns the notes whose nights overlap the range, newest first", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    const add = async (body: string, fields: Partial<AddNote>): Promise<void> => {
      noteOf(await notes.add({ ...NOTE, body, ...fields }, SAM));
    };

    await add("before", { firstNight: night("2030-03-09") });
    await add("ends on the first night", {
      firstNight: night("2030-03-05"),
      lastNight: night("2030-03-10"),
    });
    await add("starts on the last night", { firstNight: night("2030-03-20") });
    await add("after", { firstNight: night("2030-03-21") });
    await add("the month", { firstNight: night("2030-03-01"), datePrecision: DatePrecision.Month });
    await add("last month", {
      firstNight: night("2030-02-01"),
      datePrecision: DatePrecision.Month,
    });
    await add("the year", { firstNight: night("2030-01-01"), datePrecision: DatePrecision.Year });
    await add("last year", { firstNight: night("2029-01-01"), datePrecision: DatePrecision.Year });

    const found = await notes.list({ from: night("2030-03-10"), to: night("2030-03-20") });

    expect(found.map(({ body }) => body)).toEqual([
      "starts on the last night",
      "ends on the first night",
      "the month",
      "the year",
    ]);
  });

  test("returns only the notes in the category", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    noteOf(await notes.add(NOTE, SAM));
    noteOf(await notes.add({ ...NOTE, category: NoteCategory.Illness, body: "A cold." }, SAM));

    const found = await notes.list({ category: NoteCategory.Illness });

    expect(found.map(({ body }) => body)).toEqual(["A cold."]);
  });
});

describe("NotesService.update", () => {
  test("changes only the fields in the patch and records the editor", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));

    const edited = noteOf(
      await notes.update(
        {
          id: added.id,
          loadedUpdatedAt: null,
          body: "Switched back.",
          lastNight: night("2030-03-16"),
        },
        ALEX,
      ),
    );

    expect(edited).toMatchObject({
      firstNight: NOTE.firstNight,
      lastNight: night("2030-03-16"),
      category: NOTE.category,
      body: "Switched back.",
      authorEmail: SAM.email,
      updatedByEmail: ALEX.email,
      updatedByName: ALEX.name,
      updatedByChannel: ALEX.channel,
    });
    expect(edited.updatedAt).toBeInstanceOf(Temporal.Instant);
    expect(noteOf(await notes.get(added.id))).toEqual(edited);
  });

  test("checks the stored time range against the nights in the patch", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const timed = {
      ...NOTE,
      startsAt: Temporal.Instant.from("2030-03-15T02:00:00Z"),
      endsAt: Temporal.Instant.from("2030-03-15T03:00:00Z"),
    };
    const added = noteOf(await notes.add(timed, SAM));

    const outcome = await notes.update(
      { id: added.id, loadedUpdatedAt: null, firstNight: night("2030-03-20") },
      SAM,
    );

    expect(outcome).toMatchObject({ kind: "invalid", reason: "time_range_outside_nights" });
    expect(noteOf(await notes.get(added.id))).toEqual(added);
  });

  test("returns a broken date constraint as invalid input", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));

    const outcome = await notes.update(
      { id: added.id, loadedUpdatedAt: null, lastNight: night("2030-03-01") },
      SAM,
    );

    expect(outcome).toMatchObject({ kind: "invalid", reason: "notes_last_night_order" });
  });

  test("keeps a finding note read-only except for its body", async ({ databaseUrl }) => {
    const { notes, db } = await harness(databaseUrl);
    const [finding] = await db
      .insert(notesTable)
      .values({
        firstNight: night("2030-03-01"),
        lastNight: night("2030-03-14"),
        category: NoteCategory.Finding,
        body: "Leak rose after the mask change.",
        authorEmail: SAM.email,
        authorName: SAM.name,
        authorChannel: SAM.channel,
      })
      .returning({ id: notesTable.id });
    const id = finding?.id ?? 0;

    const outcome = await notes.update(
      { id, loadedUpdatedAt: null, category: NoteCategory.Other },
      SAM,
    );
    const redated = await notes.update(
      { id, loadedUpdatedAt: null, lastNight: night("2030-03-15") },
      SAM,
    );
    const edited = noteOf(
      await notes.update({ id, loadedUpdatedAt: null, body: "Leak rose." }, SAM),
    );

    expect(outcome).toMatchObject({ kind: "invalid", reason: "finding_read_only" });
    expect(redated).toMatchObject({ kind: "invalid", reason: "finding_read_only" });
    expect(edited).toMatchObject({ category: NoteCategory.Finding, body: "Leak rose." });
  });

  test("stores the version that each edit replaces", async ({ databaseUrl }) => {
    const { notes, db } = await harness(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));
    const { id } = added;

    const first = noteOf(await notes.update({ id, loadedUpdatedAt: null, body: "First." }, AGENT));
    const second = noteOf(
      await notes.update({ id, loadedUpdatedAt: first.updatedAt, body: "Second." }, SAM),
    );
    await notes.update({ id, loadedUpdatedAt: null, body: "Conflicting." }, ALEX);
    await notes.update(
      { id, loadedUpdatedAt: second.updatedAt, lastNight: night("2030-03-01") },
      ALEX,
    );

    const versions = await db.select().from(noteVersions).orderBy(noteVersions.id);
    expect(versions).toMatchObject([
      { noteId: id, replacedAt: first.updatedAt, note: toJson(added) },
      { noteId: id, replacedAt: second.updatedAt, note: toJson(first) },
    ]);
  });

  test("lists a note's versions, newest first, and includes who saved each one", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    const range = {
      startsAt: Temporal.Instant.from("2030-03-15T03:00:00Z"),
      endsAt: Temporal.Instant.from("2030-03-15T04:00:00Z"),
    };
    const added = noteOf(await notes.add({ ...NOTE, ...range }, SAM));
    const { id } = added;
    const other = noteOf(await notes.add(NOTE, ALEX));
    await notes.update({ id: other.id, loadedUpdatedAt: null, body: "Another note." }, ALEX);

    const first = noteOf(await notes.update({ id, loadedUpdatedAt: null, body: "First." }, AGENT));
    const second = noteOf(
      await notes.update({ id, loadedUpdatedAt: first.updatedAt, body: "Second." }, ALEX),
    );

    const versionId = expect.any(Number) as unknown;
    expect(await notes.listVersions(id)).toEqual({
      kind: "found",
      versions: [
        { versionId: null, savedBy: ALEX, savedAt: second.updatedAt, note: second },
        { versionId, savedBy: AGENT, savedAt: first.updatedAt, note: first },
        { versionId, savedBy: SAM, savedAt: added.createdAt, note: added },
      ],
    });
  });

  test("lists one version of a note that nobody edited, and returns not_found for an unknown ID", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    const note = noteOf(await notes.add(NOTE, SAM));

    expect(await notes.listVersions(note.id)).toEqual({
      kind: "found",
      versions: [{ versionId: null, savedBy: SAM, savedAt: note.createdAt, note }],
    });
    expect(await notes.listVersions(note.id + 1)).toEqual({ kind: "not_found" });
  });

  test("returns conflict for an edit of a note that changed since it was loaded", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    const { id, updatedAt: loadedUpdatedAt } = noteOf(await notes.add(NOTE, SAM));

    const first = noteOf(await notes.update({ id, loadedUpdatedAt, body: "First." }, ALEX));
    const second = await notes.update({ id, loadedUpdatedAt, body: "Second." }, SAM);

    expect(second).toEqual({ kind: "conflict" });
    expect(noteOf(await notes.get(id))).toEqual(first);
  });

  test("saves one of two edits that run at the same time", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const { id } = noteOf(await notes.add(NOTE, SAM));

    const outcomes = await Promise.all([
      notes.update({ id, loadedUpdatedAt: null, body: "Sam's." }, SAM),
      notes.update({ id, loadedUpdatedAt: null, body: "Alex's." }, ALEX),
    ]);

    expect(outcomes.filter(({ kind }) => kind === "saved")).toHaveLength(1);
    expect(outcomes).toContainEqual({ kind: "conflict" });
  });

  test("saves an edit of the current note, even after a delete and restore", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    const { id } = noteOf(await notes.add(NOTE, SAM));
    const first = noteOf(await notes.update({ id, loadedUpdatedAt: null, body: "First." }, ALEX));
    noteOf(await notes.remove(id));
    noteOf(await notes.restore(id));

    const second = noteOf(
      await notes.update({ id, loadedUpdatedAt: first.updatedAt, body: "Second." }, SAM),
    );

    expect(second.body).toBe("Second.");
    expect(second.updatedAt).not.toEqual(first.updatedAt);
  });

  test("returns not_found for a deleted note and for an unknown ID", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));
    noteOf(await notes.remove(added.id));

    const deleted = await notes.update(
      { id: added.id, loadedUpdatedAt: null, body: "Edited." },
      SAM,
    );
    const missing = await notes.update(
      { id: added.id + 1, loadedUpdatedAt: null, body: "Edited." },
      SAM,
    );

    expect(deleted).toEqual({ kind: "not_found" });
    expect(missing).toEqual({ kind: "not_found" });
  });
});

describe("NotesService.remove and restore", () => {
  test("remove hides the note from the list, and get still returns it", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));

    const removed = noteOf(await notes.remove(added.id));

    expect(removed.deletedAt).toBeInstanceOf(Temporal.Instant);
    expect(await notes.list({})).toEqual([]);
    expect(noteOf(await notes.get(added.id))).toEqual(removed);
  });

  test("a second remove keeps the first deletion time", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));
    const removed = noteOf(await notes.remove(added.id));

    expect(noteOf(await notes.remove(added.id))).toEqual(removed);
  });

  test("restore brings the note back with its fields intact", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = noteOf(await notes.add(NOTE, SAM));
    noteOf(await notes.remove(added.id));

    const restored = noteOf(await notes.restore(added.id));

    expect(restored).toEqual(added);
    expect(await notes.list({})).toEqual([added]);
    expect(noteOf(await notes.restore(added.id))).toEqual(added);
  });

  test("both return not_found for an unknown ID", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    expect(await notes.remove(404)).toEqual({ kind: "not_found" });
    expect(await notes.restore(404)).toEqual({ kind: "not_found" });
  });
});
