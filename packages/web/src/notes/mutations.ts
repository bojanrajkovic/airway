import type { Note } from "@airway/contract/api/procedures";
import { useMutation } from "@tanstack/react-query";
import { getHttpStatus } from "../api/errors.ts";
import type { Api } from "../api/trpc.ts";
import { toastQueue } from "../ui/aria/Toast.tsx";
import { createNotesQueries } from "./queries.ts";

/**
 * Marks every cached `notes.list` result stale, whatever its input, so the notes list and the
 * trends page fetch their notes again.
 */
export async function invalidateNoteLists(api: Api): Promise<void> {
  await api.queryClient.invalidateQueries({ queryKey: api.trpc.notes.list.pathKey() });
}

/** Returns a mutation that calls `notes.add` and then marks every `notes.list` result stale. */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the mutation's types
export function useAddNote(api: Api) {
  return useMutation(
    api.trpc.notes.add.mutationOptions({
      // The page navigates without waiting for the lists to fetch again.
      onSuccess: () => {
        void invalidateNoteLists(api);
      },
    }),
  );
}

/**
 * Stores `note` as the `notes.get` result for its ID and marks every `notes.list` result stale,
 * without waiting for the lists to fetch again.
 */
function storeNote(api: Api, note: Note): void {
  api.queryClient.setQueryData(createNotesQueries(api.trpc).note(note.id).queryKey, note);
  void invalidateNoteLists(api);
}

// A toast stays up this long unless the person closes it.
const TOAST_MS = 8000;

/** Shows an error toast with the failed action and the server's message. */
function toastError(action: string, error: { message: string }): void {
  toastQueue.add(
    { title: `Couldn't ${action} the note. ${error.message}`, action: null },
    { timeout: TOAST_MS },
  );
}

/**
 * Returns a mutation that calls `notes.update` and then stores the edited note. When the server
 * rejects the save with `CONFLICT`, the mutation fetches the note again before the page's `onError`
 * runs, so `onError` can read the other person's version from the cache. If that fetch fails, the
 * cached note doesn't change.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the mutation's types
export function useUpdateNote(api: Api) {
  return useMutation(
    api.trpc.notes.update.mutationOptions({
      onSuccess: (note) => {
        storeNote(api, note);
      },
      onError: async (error, { id }) => {
        if (getHttpStatus(error) === 409) {
          // `staleTime: 0` forces a fetch, because the cached note is out of date.
          await api.queryClient
            .query({ ...createNotesQueries(api.trpc).note(id), staleTime: 0 })
            .catch(() => undefined);
        }
      },
    }),
  );
}

/**
 * Resolves to the callbacks that `useDeleteNote` runs after a delete. `onDeleted` leaves the note
 * page, and the toast's Undo button calls `onUndo`.
 */
type DeleteCallbacks = { onDeleted: () => Promise<void>; onUndo: (note: Note) => void };

/**
 * Returns a mutation that calls `notes.delete`. When the delete succeeds, the mutation:
 *
 * 1. marks every `notes.list` result stale,
 * 2. runs `onDeleted`,
 * 3. stores the deleted note as the `notes.get` result for the note's ID, and
 * 4. shows the "Note deleted" toast.
 *
 * When the delete fails, the mutation shows an error toast.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the mutation's types
export function useDeleteNote(api: Api, { onDeleted, onUndo }: DeleteCallbacks) {
  return useMutation(
    api.trpc.notes.delete.mutationOptions({
      onSuccess: async (note) => {
        // Marks the note lists stale, so the /notes loader fetches them again and gets a list
        // without the deleted note.
        void invalidateNoteLists(api);
        // Leaves the note page before writing the deleted note to the cache, so the page never
        // renders the deleted note. If navigation fails, the handler still updates the cache and
        // shows the toast.
        await onDeleted().catch(() => undefined);
        api.queryClient.setQueryData(createNotesQueries(api.trpc).note(note.id).queryKey, note);
        toastQueue.add(
          {
            title: "Note deleted",
            action: {
              label: "Undo",
              onAction: () => {
                onUndo(note);
              },
            },
          },
          { timeout: TOAST_MS },
        );
      },
      onError: (error) => {
        toastError("delete", error);
      },
    }),
  );
}

/** Returns a mutation that calls `notes.restore` and stores the restored note. A failure shows an error toast. */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the mutation's types
export function useRestoreNote(api: Api) {
  return useMutation(
    api.trpc.notes.restore.mutationOptions({
      onSuccess: (note) => {
        storeNote(api, note);
      },
      onError: (error) => {
        toastError("restore", error);
      },
    }),
  );
}

/**
 * Returns a mutation that fetches a note's versions each time the person opens the history. It's a
 * mutation rather than a query so that the open history doesn't change when the tab regains focus.
 * It also stores the latest
 * version as the note's `notes.get` result. `reset` closes the history. A failure shows an error toast.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the mutation's types
export function useNoteHistory(api: Api, id: number) {
  return useMutation({
    mutationFn: async () =>
      await api.queryClient.query({ ...createNotesQueries(api.trpc).versions(id), staleTime: 0 }),
    onSuccess: ([latest]) => {
      // "Edit from this version" compares the earlier version with the cached note, so a stale note
      // could hide a difference.
      api.queryClient.setQueryData(createNotesQueries(api.trpc).note(id).queryKey, latest.note);
    },
    onError: (error) => {
      toastQueue.add(
        { title: `Couldn't load the note's history. ${error.message}`, action: null },
        { timeout: TOAST_MS },
      );
    },
  });
}
