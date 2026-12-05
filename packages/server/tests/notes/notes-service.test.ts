import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import { describe, expect, it } from "vitest";
import { validateNote } from "../../src/notes/notes-service.ts";

const ZONE = "America/New_York";
const night = (date: string): Temporal.PlainDate => Temporal.PlainDate.from(date);
const at = (time: string): Temporal.Instant => Temporal.Instant.from(time);

// Noon on 2030-01-15 in New York is 17:00 UTC.
const OTHER = { category: NoteCategory.Other, datePrecision: DatePrecision.Day };
const JANUARY = { ...OTHER, firstNight: night("2030-01-15"), lastNight: null };
const OUTSIDE = { kind: "invalid", reason: "time_range_outside_nights" };

describe("validateNote", () => {
  it.each([
    ["a note without a time range", { startsAt: null, endsAt: null }],
    [
      "a range from noon on the night to noon on the next day",
      { startsAt: at("2030-01-15T17:00:00Z"), endsAt: at("2030-01-16T17:00:00Z") },
    ],
  ])("accepts %s", (_name, range) => {
    expect(validateNote({ ...JANUARY, ...range }, ZONE)).toEqual({ kind: "ok" });
  });

  it.each([
    [
      "starts before noon on the first night",
      { startsAt: at("2030-01-15T16:59:00Z"), endsAt: at("2030-01-16T03:00:00Z") },
    ],
    [
      "ends after noon on the day after the night",
      { startsAt: at("2030-01-16T03:00:00Z"), endsAt: at("2030-01-16T17:01:00Z") },
    ],
  ])("refuses a range that %s", (_name, range) => {
    expect(validateNote({ ...JANUARY, ...range }, ZONE)).toEqual(OUTSIDE);
  });

  it("measures the end from the last night when the note has one", () => {
    const nights = { ...OTHER, firstNight: night("2030-01-15"), lastNight: night("2030-01-17") };
    const startsAt = at("2030-01-15T20:00:00Z");

    expect(validateNote({ ...nights, startsAt, endsAt: at("2030-01-18T17:00:00Z") }, ZONE)).toEqual(
      { kind: "ok" },
    );
    expect(validateNote({ ...nights, startsAt, endsAt: at("2030-01-18T17:01:00Z") }, ZONE)).toEqual(
      OUTSIDE,
    );
  });

  it("measures noon on the CPAP's clock, which stays on winter time in summer", () => {
    // In July, noon on the CPAP's clock is 17:00 UTC, which is 13:00 in New York.
    const july = { ...OTHER, firstNight: night("2030-07-15"), lastNight: null };
    const endsAt = at("2030-07-16T03:00:00Z");

    expect(validateNote({ ...july, startsAt: at("2030-07-15T17:00:00Z"), endsAt }, ZONE)).toEqual({
      kind: "ok",
    });
    expect(validateNote({ ...july, startsAt: at("2030-07-15T16:30:00Z"), endsAt }, ZONE)).toEqual(
      OUTSIDE,
    );
  });

  const FINDING = {
    ...JANUARY,
    lastNight: night("2030-01-20"),
    category: NoteCategory.Finding,
    startsAt: null,
    endsAt: null,
  };

  it.each([
    ["category", { category: NoteCategory.Other }],
    ["first night", { firstNight: night("2030-01-14") }],
    ["last night", { lastNight: null }],
    ["precision", { datePrecision: DatePrecision.Month }],
    ["time range", { startsAt: at("2030-01-15T20:00:00Z"), endsAt: at("2030-01-15T21:00:00Z") }],
  ])("refuses an edit to a finding note's %s", (_name, change) => {
    expect(validateNote({ ...FINDING, ...change }, ZONE, FINDING)).toEqual({
      kind: "invalid",
      reason: "finding_read_only",
    });
  });

  it("accepts an edit that keeps a finding note's nights and category", () => {
    const again = { ...FINDING, lastNight: night("2030-01-20") };

    expect(validateNote(again, ZONE, FINDING)).toEqual({ kind: "ok" });
  });

  it("accepts a category change on a note in another category", () => {
    const note = { ...JANUARY, startsAt: null, endsAt: null };

    expect(validateNote(note, ZONE, { ...note, category: NoteCategory.Illness })).toEqual({
      kind: "ok",
    });
  });

  it("passes a time range on a month note, which a table constraint refuses", () => {
    const march = {
      ...OTHER,
      firstNight: night("2030-03-01"),
      lastNight: null,
      datePrecision: DatePrecision.Month,
      startsAt: at("2030-03-15T03:00:00Z"),
      endsAt: at("2030-03-15T04:00:00Z"),
    };

    expect(validateNote(march, ZONE)).toEqual({ kind: "ok" });
  });
});
