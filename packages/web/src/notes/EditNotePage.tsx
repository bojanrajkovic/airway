import type { Note } from "@airway/contract/api/procedures";
import { NoteCategory } from "@airway/contract/notes/values";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { AddNote } from "@airway/contract/notes/inputs";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";
import { getHttpStatus } from "../api/errors.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useUpdateNote } from "./mutations.ts";
import { NoteConflict } from "./NoteConflict.tsx";
import { getChangedFields, toFormValues } from "./noteInput.ts";
import { NoteForm } from "./NoteForm.tsx";
import { createNotesQueries } from "./queries.ts";

const route = getRouteApi("/notes/$id/edit");

/**
 * Picks the form's error message after a save fails. `loaded` is the note as the form loaded it,
 * and `seen` is the newest version that the person has seen. Returns null when no save has failed.
 */
function renderServerMessage(
  error: { message: string } | null,
  loaded: Note,
  seen: Note,
): React.ReactNode {
  if (error === null) {
    return null;
  }

  const status = getHttpStatus(error);

  if (status === 400) {
    return error.message;
  }

  // The note was deleted after the page loaded, so a retry can't succeed.
  if (status === 404 || seen.deletedAt !== null) {
    return (
      <>
        This note was deleted.{" "}
        <Link to="/notes/$id" params={{ id: String(loaded.id) }} search>
          Restore it
        </Link>{" "}
        to edit it.
      </>
    );
  }

  // After a conflict, `seen.updatedAt` still equals `loaded.updatedAt` only if the page couldn't
  // fetch the stored note. `!==` compares Temporal objects by identity, so this compares
  // their text.
  if (status === 409 && String(seen.updatedAt) !== String(loaded.updatedAt)) {
    return <NoteConflict loaded={loaded} stored={seen} />;
  }

  return "Couldn't save the note. Try again.";
}

/**
 * Renders the form that edits a note, filled in from the current note or from the
 * earlier version whose ID is in the `version` search param. Saving calls `notes.update` with
 * the fields that changed, or returns to the note without a call when none did. When the server
 * rejects a save with `BAD_REQUEST`, the form shows the server's message above the buttons. When
 * the note is deleted after the form opens, the form links to the note page, which has the
 * Restore button. When someone else saved the note first, the form keeps the person's text and
 * shows what changed. The next save applies the person's changes to the newer version.
 */
export function EditNotePage(): React.JSX.Element {
  const { api, noteId } = route.useRouteContext();
  const navigate = route.useNavigate();
  const zone = useHomeZone();
  const noteQuery = createNotesQueries(api.trpc).note(noteId);
  const current = useSuspenseQuery(noteQuery).data;
  // The query fetches the note again when the tab regains focus. The page compares the form's
  // values with the note that the form opened with, so a save sends only the fields that the person
  // changed.
  // The form starts with the values of `source`, which is the current note or an earlier version.
  const [notes, setNotes] = useState({
    source: route.useLoaderData(),
    note: current,
    seen: current,
  });
  const { source, note, seen } = notes;
  const update = useUpdateNote(api);

  const returnToNote = (): void => {
    void navigate({ to: "/notes/$id", params: { id: String(noteId) }, search: true });
  };

  const save = (fields: Partial<AddNote>): void => {
    const changes = getChangedFields(note, fields);

    // Pressing Enter in a field can submit the form again while a save runs.
    if (update.isPending) {
      return;
    }

    if (Object.keys(changes).length === 0) {
      returnToNote();
    } else {
      update.mutate(
        { id: noteId, loadedUpdatedAt: seen.updatedAt, ...changes },
        {
          onSuccess: returnToNote,
          onError: (error) => {
            if (getHttpStatus(error) === 409) {
              setNotes({
                source,
                note,
                seen: api.queryClient.getQueryData(noteQuery.queryKey) ?? seen,
              });
            }
          },
        },
      );
    }
  };

  const common = {
    title: "Edit note",
    initial: toFormValues(source, zone),
    notice: null,
    storedRange:
      source.startsAt === null || source.endsAt === null
        ? null
        : { startsAt: source.startsAt, endsAt: source.endsAt },
    pending: update.isPending,
    serverMessage: renderServerMessage(update.error, note, seen),
    onSubmitStart: () => {
      // Clears the previous save's server message so the form doesn't show it next to new field
      // errors.
      if (!update.isPending) {
        update.reset();
      }
    },
    onCancel: returnToNote,
  };

  return note.category === NoteCategory.Finding ? (
    <NoteForm {...common} fields="body" onSubmit={save} />
  ) : (
    <NoteForm {...common} fields="all" onSubmit={save} />
  );
}
