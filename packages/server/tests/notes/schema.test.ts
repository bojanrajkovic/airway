import type { AddNote } from "@airway/contract/notes/inputs";
import { expectTypeOf, test } from "vitest";
import type { notes } from "../../src/notes/schema.ts";

test("each AddNote field is assignable to its column in the notes table's insert type", () => {
  expectTypeOf<AddNote>().toExtend<Pick<typeof notes.$inferInsert, keyof AddNote>>();
});
