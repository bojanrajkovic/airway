import { NoteId } from "@airway/contract/notes/inputs";
import { NoteCategory } from "@airway/contract/notes/values";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";

// Rejects leading zeros so that each note has one URL.
const NoteIdParam = z
  .string()
  .regex(/^[1-9]\d*$/v)
  .transform(Number)
  .pipe(NoteId.shape.id);

/**
 * Parses the `$id` path param of `/notes/$id` into a note ID. Returns a `ZodError` for anything
 * other than a positive integer.
 */
export function parseNoteId(param: string): Result<number, z.ZodError> {
  const parsed = NoteIdParam.safeParse(param);

  return parsed.success ? ok(parsed.data) : err(parsed.error);
}

/**
 * Parses the notes routes' search params. `category` filters the list. The parser drops an
 * unknown `category`, so an old or mistyped link opens the page with every note listed.
 */
export const NotesSearch = z.object({
  category: z.enum(NoteCategory).optional().catch(undefined),
});

// Keeps a param as the text in the address. The router reads `night=5` as a number, so the parser
// turns each value back into text.
const Text = z.coerce.string().optional();

/**
 * Parses the three search params that a link from the waveform viewer sets on `/notes/new`: a
 * night and the two instants of a time range. Each param stays as text, and `notePrefill` parses
 * the three together.
 */
export const NewNoteSearch = z.object({ night: Text, from: Text, to: Text });
