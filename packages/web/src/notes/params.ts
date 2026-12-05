import { NoteCategory } from "@airway/contract/notes/values";
import { z } from "zod";

/**
 * Parses the notes routes' search params. `category` filters the list. The parser drops an
 * unknown `category`, so an old or mistyped link opens the page with every note listed.
 */
export const NotesSearch = z.object({
  category: z.enum(NoteCategory).optional().catch(undefined),
});
