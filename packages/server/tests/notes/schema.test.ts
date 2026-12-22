import type { Note } from "@airway/contract/api/procedures";
import { expectTypeOf, test } from "vitest";
import type { notes } from "../../src/notes/schema.ts";

// The server sends whole rows, so a column that's missing from `Note` would still reach API clients.
test("a row of the notes table has exactly the fields of the API's Note", () => {
  // `branded` makes `toEqualTypeOf` compare the types field by field. The default comparison
  // requires identical types, and TypeScript doesn't treat Drizzle's types for the enum columns as
  // identical to the enums.
  expectTypeOf<typeof notes.$inferSelect>().branded.toEqualTypeOf<Note>();
});
