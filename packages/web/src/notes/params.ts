import { NoteId } from "@airway/contract/notes/inputs";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { NoteCategory } from "@airway/contract/notes/values";
import { z } from "zod";

// Rejects leading zeros so that each note has one URL.
const NoteIdParam = z
  .string()
  .regex(/^[1-9]\d*$/v)
  .transform(Number)
  .pipe(NoteId.shape.id);

/**
 * Parses the `$id` path param of `/notes/$id` into a note ID. The parse succeeds
 * only when `param` is a positive integer without leading zeros.
 */
export function parseNoteId(param: string): z.ZodSafeParseResult<number> {
  return NoteIdParam.safeParse(param);
}

/**
 * Parses the notes routes' search params. `category` contains the categories that filter the list. The
 * parser also accepts a single category, as in `?category=illness`. It drops unknown and repeated
 * categories. If that leaves an empty list, `category` is undefined and the page lists every note,
 * so a mistyped link still opens the page.
 */
export const NotesSearch = z.object({
  category: z
    .union([z.string().transform((one): unknown[] => [one]), z.array(z.unknown())])
    .transform((all) => {
      const known = [...new Set(all)].filter(
        (one): one is NoteCategory =>
          typeof one === "string" && isOneOf(valuesOf(NoteCategory), one),
      );

      return known.length === 0 ? undefined : known;
    })
    .optional()
    .catch(undefined),
});

/**
 * Parses the edit page's search params. `version` is the ID of an earlier version. When it's
 * set, the form starts with that version's values.
 */
export const EditNoteSearch = z.object({
  version: z.number().int().positive().optional().catch(undefined),
});

// Keeps a param as the text in the address. The router reads `night=5` as a number, so the parser
// turns each value back into text.
const Text = z.coerce.string().optional();

/**
 * Parses the three search params that a link from the waveform viewer sets on `/notes/new`: a
 * night and the two instants of a time range. Each param stays as text, and `buildNotePrefill`
 * parses the three together.
 */
export const NewNoteSearch = z.object({ night: Text, from: Text, to: Text });
