import type { Note, NoteVersions } from "@airway/contract/api/procedures";
import { AddNote, ListNotes, NoteId, UpdateNote } from "@airway/contract/notes/inputs";
import { TRPCError } from "@trpc/server";
import type {
  NoteConflict,
  NoteFound,
  NoteMissing,
  NoteRefused,
  NoteSaved,
} from "../../notes/notes-service.ts";
import { procedure, router } from "../init.ts";

/** Returns the outcome's note. Throws a `TRPCError` when the outcome has no note. */
function noteOf(outcome: NoteSaved | NoteFound | NoteRefused | NoteMissing | NoteConflict): Note {
  switch (outcome.kind) {
    case "saved":
    case "found":
      return outcome.note;

    case "invalid":
      throw new TRPCError({ code: "BAD_REQUEST", message: outcome.message });

    case "not_found":
      throw new TRPCError({ code: "NOT_FOUND" });

    case "conflict":
      throw new TRPCError({ code: "CONFLICT" });
  }
}

export const notesRouter = router({
  /** Returns the notes whose nights overlap the range, without deleted notes. */
  list: procedure
    .input(ListNotes)
    .query(async ({ ctx, input }) => await ctx.services.notes.list(input)),
  /** Returns one note. A deleted note has `deletedAt` set. */
  get: procedure
    .input(NoteId)
    .query(async ({ ctx, input }) => noteOf(await ctx.services.notes.get(input.id))),
  /** Returns every version of a note, newest first. */
  versions: procedure.input(NoteId).query(async ({ ctx, input }): Promise<NoteVersions> => {
    const outcome = await ctx.services.notes.listVersions(input.id);
    if (outcome.kind === "not_found") {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return outcome.versions;
  }),
  /** Stores a note with the caller as its author. */
  add: procedure
    .input(AddNote)
    .mutation(async ({ ctx, input }) => noteOf(await ctx.services.notes.add(input, ctx.author))),
  /** Changes the fields in the input and records the caller as the editor. */
  update: procedure
    .input(UpdateNote)
    .mutation(async ({ ctx, input }) => noteOf(await ctx.services.notes.update(input, ctx.author))),
  /** Marks a note deleted and returns it, so the web app can offer to undo the delete. */
  delete: procedure
    .input(NoteId)
    .mutation(async ({ ctx, input }) => noteOf(await ctx.services.notes.remove(input.id))),
  /** Clears `deletedAt` and returns the note. */
  restore: procedure
    .input(NoteId)
    .mutation(async ({ ctx, input }) => noteOf(await ctx.services.notes.restore(input.id))),
});
