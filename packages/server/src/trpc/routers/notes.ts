import { AddNote, ListNotes, NoteId, UpdateNote } from "@airway/contract/notes/inputs";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { NoteError } from "../../notes/notes-service.ts";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";

const code = (error: NoteError): TRPC_ERROR_CODE_KEY => {
  switch (error.kind) {
    case "invalid":
      return "BAD_REQUEST";

    case "not_found":
      return "NOT_FOUND";

    case "unavailable":
      return "SERVICE_UNAVAILABLE";
  }
};

export const notesRouter = router({
  /** Returns the notes whose nights overlap the range, without deleted notes. */
  list: procedure
    .input(ListNotes)
    .query(async ({ ctx, input }) => await toTRPC(ctx.services.notes.list(input), code)),
  /** Returns one note. A deleted note has `deletedAt` set. */
  get: procedure
    .input(NoteId)
    .query(async ({ ctx, input }) => await toTRPC(ctx.services.notes.get(input.id), code)),
  /** Stores a note with the caller as its author. */
  add: procedure
    .input(AddNote)
    .mutation(
      async ({ ctx, input }) => await toTRPC(ctx.services.notes.add(input, ctx.author), code),
    ),
  /** Changes the fields in the input and records the caller as the editor. */
  update: procedure
    .input(UpdateNote)
    .mutation(
      async ({ ctx, input }) => await toTRPC(ctx.services.notes.update(input, ctx.author), code),
    ),
  /** Marks a note deleted and returns it, so the web app can offer to undo the delete. */
  delete: procedure
    .input(NoteId)
    .mutation(async ({ ctx, input }) => await toTRPC(ctx.services.notes.remove(input.id), code)),
  /** Clears `deletedAt` and returns the note. */
  restore: procedure
    .input(NoteId)
    .mutation(async ({ ctx, input }) => await toTRPC(ctx.services.notes.restore(input.id), code)),
});
