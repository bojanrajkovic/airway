import { Writable } from "node:stream";
import { Channel, type Author } from "@airway/contract/author";
import type { AddNote } from "@airway/contract/notes/api";
import { MAX_BODY_LENGTH } from "@airway/contract/notes/schema";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import { test } from "@airway/testing/postgres";
import { pino, type Logger } from "pino";
import { describe, expect } from "vitest";
import { NotesService } from "../../src/notes/notes-service.ts";
import { notesPools } from "../support/notes.ts";

const SAM: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Web };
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
  const pools = await notesPools(databaseUrl);

  return new NotesService(pools.write.db, { logger, timeZone: "America/New_York" });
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
