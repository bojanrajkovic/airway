import type { AddNote } from "@airway/contract/notes/inputs";
import { NoteCategory } from "@airway/contract/notes/values";
import { expect, it } from "vitest";
import { getChangedFields } from "../../src/notes/noteInput.ts";
import { ILLNESS_NOTE } from "../support/notes.ts";

// A note for the nights of Sep 14 to 20, with a time range on Sep 17 that an agent stored.
const NOTE = {
  ...ILLNESS_NOTE,
  firstNight: Temporal.PlainDate.from("2026-09-14"),
  lastNight: Temporal.PlainDate.from("2026-09-20"),
  startsAt: Temporal.Instant.from("2026-09-17T03:00:00Z"),
  endsAt: Temporal.Instant.from("2026-09-17T07:00:00Z"),
};
const UNCHANGED: AddNote = {
  firstNight: NOTE.firstNight,
  lastNight: NOTE.lastNight,
  datePrecision: NOTE.datePrecision,
  startsAt: NOTE.startsAt,
  endsAt: NOTE.endsAt,
  category: NoteCategory.Illness,
  body: NOTE.body,
};

it("returns only the body, without the stored range, when only the body changed", () => {
  expect(getChangedFields(NOTE, { ...UNCHANGED, body: "Travel week." })).toEqual({
    body: "Travel week.",
  });
});

it("returns an empty patch when no field changed", () => {
  expect(getChangedFields(NOTE, UNCHANGED)).toEqual({});
});
