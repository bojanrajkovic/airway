import { NoteCategory } from "@airway/contract/notes/values";
import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { FindingPage } from "./FindingPage.tsx";
import { useDeleteNote, useNoteHistory, useRestoreNote } from "./mutations.ts";
import { NoteHistory } from "./NoteHistory.tsx";
import { NoteView } from "./NoteView.tsx";
import { createNotesQueries } from "./queries.ts";

const route = getRouteApi("/notes/$id");

/**
 * Renders the note that the route's loader fetched, in `FindingPage` for a finding and in
 * `NoteView` for any other note. Deleting the note opens the list and shows the "Note deleted"
 * toast. Its Undo button restores the note and opens it again. The Restore button on a deleted
 * note restores it in place. Pressing "edited by" replaces the note with its history.
 */
export function NotePage(): React.JSX.Element {
  const { api, noteId } = route.useRouteContext();
  const navigate = route.useNavigate();
  const note = useSuspenseQuery(createNotesQueries(api.trpc).note(noteId)).data;
  const restore = useRestoreNote(api);
  const history = useNoteHistory(api, noteId);
  // The toast outlives this page, so Undo uses `mutateAsync`, whose promise settles after the page
  // unmounts. `useRestoreNote` shows the error toast for a failure.
  const remove = useDeleteNote(api, {
    onDeleted: async () => {
      await navigate({ to: "/notes", search: true });
    },
    onUndo: (deleted) => {
      restore.mutateAsync({ id: deleted.id }).then(
        async () => {
          await navigate({ to: "/notes/$id", params: { id: String(deleted.id) }, search: true });
        },
        () => undefined,
      );
    },
  });
  if (history.data !== undefined) {
    return (
      <NoteHistory
        versions={history.data}
        onClose={() => {
          history.reset();
        }}
      />
    );
  }

  const props = {
    note,
    busy: remove.isPending || restore.isPending,
    onDelete: () => {
      remove.mutate({ id: noteId });
    },
    onRestore: () => {
      restore.mutate({ id: noteId });
    },
    onOpenHistory: () => {
      history.mutate();
    },
  };

  return note.category === NoteCategory.Finding ? (
    <FindingPage {...props} />
  ) : (
    <NoteView {...props} actions={null}>
      {null}
    </NoteView>
  );
}
