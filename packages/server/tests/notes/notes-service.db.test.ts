import { Writable } from "node:stream";
import { Channel, type Author } from "@airway/contract/author";
import type { AddNote } from "@airway/contract/notes/api";
import { notes as notesTable } from "@airway/contract/notes/schema";
import { DatePrecision, MAX_BODY_LENGTH, NoteCategory } from "@airway/contract/notes/values";
import { test } from "@airway/testing/postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { pino, type Logger } from "pino";
import { describe, expect } from "vitest";
import { NotesService } from "../../src/notes/notes-service.ts";
import { notesPools } from "../support/notes.ts";

const SAM: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Web };
const ALEX: Author = { email: "alex@example.test", name: "Alex Kim", channel: Channel.Web };
const night = (date: string): Temporal.PlainDate => Temporal.PlainDate.from(date);

const NOTE: AddNote = {
  firstNight: night("2030-03-14"),
  category: NoteCategory.Equipment,
  body: "Switched to the nasal mask.",
};

async function notesOn(
  databaseUrl: string,
  logger: Logger = pino({ level: "silent" }),
): Promise<NotesService> {
  const { notes } = await harness(databaseUrl, logger);

  return notes;
}

type Harness = { notes: NotesService; db: NodePgDatabase };

async function harness(
  databaseUrl: string,
  logger: Logger = pino({ level: "silent" }),
): Promise<Harness> {
  const { db } = (await notesPools(databaseUrl)).write;

  return {
    notes: new NotesService(db, {
      logger,
      timeZone: "America/New_York",
      publicUrl: new URL("https://airway.example.test"),
    }),
    db,
  };
}

describe("NotesService.add", () => {
  test("stores the note with its author and returns it", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();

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
    expect((await notes.get(added.id))._unsafeUnwrap()).toEqual(added);
  });

  test("refuses a time range outside the note's nights", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const input = {
      ...NOTE,
      startsAt: Temporal.Instant.from("2030-03-16T02:00:00Z"),
      endsAt: Temporal.Instant.from("2030-03-16T03:00:00Z"),
    };

    expect((await notes.add(input, SAM))._unsafeUnwrapErr()).toMatchObject({
      kind: "invalid",
      reason: "time_range_outside_nights",
    });
    expect((await notes.list({}))._unsafeUnwrap()).toEqual([]);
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

    const error = (await notes.add({ ...NOTE, ...fields }, SAM))._unsafeUnwrapErr();

    expect(error).toMatchObject({ kind: "invalid", reason });
  });

  test("logs a failed insert's constraint and leaves the body out", async ({ databaseUrl }) => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const notes = await notesOn(databaseUrl, pino(sink));
    // The input schema refuses a body this long, so the service receives one only through a bug.
    const body = "marker-text ".repeat(MAX_BODY_LENGTH);

    const error = (await notes.add({ ...NOTE, body }, SAM))._unsafeUnwrapErr();

    expect(error.kind).toBe("unavailable");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"constraint":"notes_body_length"');
    expect(lines[0]).not.toContain("marker-text");
  });
});

describe("NotesService.get", () => {
  test("returns not_found for an unknown ID", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    expect((await notes.get(404))._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
  });
});

describe("NotesService.list", () => {
  test("returns the notes whose nights overlap the range, newest first", async ({
    databaseUrl,
  }) => {
    const notes = await notesOn(databaseUrl);
    const add = async (body: string, fields: Partial<AddNote>): Promise<void> => {
      (await notes.add({ ...NOTE, body, ...fields }, SAM))._unsafeUnwrap();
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

    const found = (
      await notes.list({ from: night("2030-03-10"), to: night("2030-03-20") })
    )._unsafeUnwrap();

    expect(found.map(({ body }) => body)).toEqual([
      "starts on the last night",
      "ends on the first night",
      "the month",
      "the year",
    ]);
  });

  test("returns only the notes in the category", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    (await notes.add(NOTE, SAM))._unsafeUnwrap();
    (
      await notes.add({ ...NOTE, category: NoteCategory.Illness, body: "A cold." }, SAM)
    )._unsafeUnwrap();

    const found = (await notes.list({ category: NoteCategory.Illness }))._unsafeUnwrap();

    expect(found.map(({ body }) => body)).toEqual(["A cold."]);
  });
});

describe("NotesService.update", () => {
  test("changes only the fields in the patch and records the editor", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();

    const edited = (
      await notes.update(
        { id: added.id, body: "Switched back.", lastNight: night("2030-03-16") },
        ALEX,
      )
    )._unsafeUnwrap();

    expect(edited).toMatchObject({
      firstNight: NOTE.firstNight,
      lastNight: night("2030-03-16"),
      category: NOTE.category,
      body: "Switched back.",
      authorEmail: SAM.email,
      updatedByEmail: ALEX.email,
      updatedByName: ALEX.name,
    });
    expect(edited.updatedAt).toBeInstanceOf(Temporal.Instant);
    expect((await notes.get(added.id))._unsafeUnwrap()).toEqual(edited);
  });

  test("checks the stored time range against the nights in the patch", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const timed = {
      ...NOTE,
      startsAt: Temporal.Instant.from("2030-03-15T02:00:00Z"),
      endsAt: Temporal.Instant.from("2030-03-15T03:00:00Z"),
    };
    const added = (await notes.add(timed, SAM))._unsafeUnwrap();

    const error = (
      await notes.update({ id: added.id, firstNight: night("2030-03-20") }, SAM)
    )._unsafeUnwrapErr();

    expect(error).toMatchObject({ kind: "invalid", reason: "time_range_outside_nights" });
    expect((await notes.get(added.id))._unsafeUnwrap()).toEqual(added);
  });

  test("returns a broken date constraint as invalid input", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();

    const error = (
      await notes.update({ id: added.id, lastNight: night("2030-03-01") }, SAM)
    )._unsafeUnwrapErr();

    expect(error).toMatchObject({ kind: "invalid", reason: "notes_last_night_order" });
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

    const error = (
      await notes.update({ id, category: NoteCategory.Other }, SAM)
    )._unsafeUnwrapErr();
    const redated = (
      await notes.update({ id, lastNight: night("2030-03-15") }, SAM)
    )._unsafeUnwrapErr();
    const edited = (await notes.update({ id, body: "Leak rose." }, SAM))._unsafeUnwrap();

    expect(error).toMatchObject({ kind: "invalid", reason: "finding_read_only" });
    expect(redated).toMatchObject({ kind: "invalid", reason: "finding_read_only" });
    expect(edited).toMatchObject({ category: NoteCategory.Finding, body: "Leak rose." });
  });

  test("returns not_found for a deleted note and for an unknown ID", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();
    (await notes.remove(added.id))._unsafeUnwrap();

    const deleted = await notes.update({ id: added.id, body: "Edited." }, SAM);
    const missing = await notes.update({ id: added.id + 1, body: "Edited." }, SAM);

    expect(deleted._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
    expect(missing._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
  });
});

describe("NotesService.remove and restore", () => {
  test("remove hides the note from the list, and get still returns it", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();

    const removed = (await notes.remove(added.id))._unsafeUnwrap();

    expect(removed.deletedAt).toBeInstanceOf(Temporal.Instant);
    expect((await notes.list({}))._unsafeUnwrap()).toEqual([]);
    expect((await notes.get(added.id))._unsafeUnwrap()).toEqual(removed);
  });

  test("a second remove keeps the first deletion time", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();
    const removed = (await notes.remove(added.id))._unsafeUnwrap();

    expect((await notes.remove(added.id))._unsafeUnwrap()).toEqual(removed);
  });

  test("restore brings the note back with its fields intact", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);
    const added = (await notes.add(NOTE, SAM))._unsafeUnwrap();
    (await notes.remove(added.id))._unsafeUnwrap();

    const restored = (await notes.restore(added.id))._unsafeUnwrap();

    expect(restored).toEqual(added);
    expect((await notes.list({}))._unsafeUnwrap()).toEqual([added]);
    expect((await notes.restore(added.id))._unsafeUnwrap()).toEqual(added);
  });

  test("both return not_found for an unknown ID", async ({ databaseUrl }) => {
    const notes = await notesOn(databaseUrl);

    expect((await notes.remove(404))._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
    expect((await notes.restore(404))._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
  });
});
