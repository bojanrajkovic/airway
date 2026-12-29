import { expect, it } from "vitest";
import { NoteCategory } from "@airway/contract/notes/values";
import { NotesSearch, parseNoteId } from "../../src/notes/params.ts";

it("parses a positive integer ID", () => {
  expect(parseNoteId("42").data).toBe(42);
});

it.each(["abc", "0", "-3", "1.5", "1e2", "042", ""])("rejects %j", (param) => {
  expect(parseNoteId(param).success).toBe(false);
});

const { Illness, Medication } = NoteCategory;

it.each([
  { category: "illness", expected: [Illness] },
  { category: ["illness", "medication"], expected: [Illness, Medication] },
  { category: ["illness", "nap", 5, "illness"], expected: [Illness] },
  { category: "nap", expected: undefined },
  { category: [], expected: undefined },
  { category: 5, expected: undefined },
])("parses the category param $category", ({ category, expected }) => {
  expect(NotesSearch.parse({ category }).category).toEqual(expected);
});
