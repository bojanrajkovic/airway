import { NoteCategory } from "@airway/contract/notes/values";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { AddNote } from "@airway/contract/notes/inputs";
import { getRouteApi, Link } from "@tanstack/react-router";
import { httpStatus } from "../api/errors.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useUpdateNote } from "./mutations.ts";
import { changedFields, toFormValues } from "./noteInput.ts";
import { NoteForm } from "./NoteForm.tsx";
import { notesQueries } from "./queries.ts";

const route = getRouteApi("/notes/$id/edit");

/**
 * Picks the form's error message from the HTTP status and the server's message after a save of
 * note `noteId` fails. Returns null when no save has failed.
 */
function serverMessage(
  noteId: number,
  status: number | null | undefined,
  message: string | undefined,
): React.ReactNode {
  if (status === null) {
    return null;
  }

  if (status === 400) {
    return message;
  }

  // The note was deleted after the page loaded, so a retry can't succeed.
  if (status === 404) {
    return (
      <>
        This note was deleted.{" "}
        <Link to="/notes/$id" params={{ id: String(noteId) }} search>
          Restore it
        </Link>{" "}
        to edit it.
      </>
    );
  }

  return "Couldn't save the note. Try again.";
}

/**
 * Renders the form that edits a note, filled in from the note. Saving calls `notes.update` with
 * the fields that changed, or returns to the note without a call when none did. When the server
 * rejects a save with `BAD_REQUEST`, the form shows the server's message above the buttons. When
 * the note is deleted after the form opens, the form links to the note page, which has the
 * Restore button.
 */
export function EditNotePage(): React.JSX.Element {
  const { api, noteId } = route.useRouteContext();
  const navigate = route.useNavigate();
  const zone = useHomeZone();
  const note = useSuspenseQuery(notesQueries(api.trpc).note(noteId)).data;
  const update = useUpdateNote(api);
  const { error } = update;

  const backToNote = (): void => {
    void navigate({ to: "/notes/$id", params: { id: String(noteId) }, search: true });
  };

  const save = (fields: Partial<AddNote>): void => {
    const changes = changedFields(note, fields);

    // Pressing Enter in a field can submit the form again while a save runs.
    if (update.isPending) {
      return;
    }

    if (Object.keys(changes).length === 0) {
      backToNote();
    } else {
      update.mutate({ id: noteId, ...changes }, { onSuccess: backToNote });
    }
  };

  const common = {
    title: "Edit note",
    initial: toFormValues(note, zone),
    notice: null,
    storedRange:
      note.startsAt === null || note.endsAt === null
        ? null
        : { startsAt: note.startsAt, endsAt: note.endsAt },
    pending: update.isPending,
    serverMessage: serverMessage(noteId, error === null ? null : httpStatus(error), error?.message),
    onSubmitStart: () => {
      // Clears the previous save's server message so the form doesn't show it next to new field
      // errors.
      if (!update.isPending) {
        update.reset();
      }
    },
    onCancel: backToNote,
  };

  return note.category === NoteCategory.Finding ? (
    <NoteForm {...common} fields="body" onSubmit={save} />
  ) : (
    <NoteForm {...common} fields="all" onSubmit={save} />
  );
}
