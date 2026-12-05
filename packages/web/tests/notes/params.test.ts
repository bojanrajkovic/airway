import { expect, it } from "vitest";
import { parseNoteId } from "../../src/notes/params.ts";

it("parses a positive integer ID", () => {
  expect(parseNoteId("42")._unsafeUnwrap()).toBe(42);
});

it.each(["abc", "0", "-3", "1.5", "1e2", "042", ""])("rejects %j", (param) => {
  expect(parseNoteId(param).isErr()).toBe(true);
});
