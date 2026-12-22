import { expect, it } from "vitest";
import { parseNoteId } from "../../src/notes/params.ts";

it("parses a positive integer ID", () => {
  expect(parseNoteId("42").data).toBe(42);
});

it.each(["abc", "0", "-3", "1.5", "1e2", "042", ""])("rejects %j", (param) => {
  expect(parseNoteId(param).success).toBe(false);
});
