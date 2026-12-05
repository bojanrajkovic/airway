import { DatePrecision } from "@airway/contract/notes/values";
import { getRouteApi } from "@tanstack/react-router";
import { httpStatus } from "../api/errors.ts";
import { useAddNote } from "./mutations.ts";
import type { NoteFormValues } from "./noteInput.ts";
import { NoteForm } from "./NoteForm.tsx";

const route = getRouteApi("/notes/new");

const EMPTY: NoteFormValues = {
  firstNight: null,
  lastNight: null,
  datePrecision: DatePrecision.Day,
  category: null,
  from: null,
  to: null,
  body: "",
};

/**
 * Renders the form that adds a note. Saving calls `notes.add` and opens the new note. When the
 * server rejects a save with `BAD_REQUEST`, the form shows the server's message above the
 * buttons. The server writes that message for a person to read.
 */
export function NewNotePage(): React.JSX.Element {
  const { api } = route.useRouteContext();
  const navigate = route.useNavigate();
  const add = useAddNote(api);
  const { error } = add;

  return (
    <NoteForm
      title="Add note"
      fields="all"
      storedRange={null}
      initial={EMPTY}
      pending={add.isPending}
      serverMessage={
        error === null
          ? null
          : httpStatus(error) === 400
            ? error.message
            : "Couldn't save the note. Try again."
      }
      onSubmitStart={() => {
        // Clears the previous save's server message so the form doesn't show it next to new field errors.
        if (!add.isPending) {
          add.reset();
        }
      }}
      onSubmit={(input) => {
        // Pressing Enter in a field can submit the form again while a save runs.
        if (add.isPending) {
          return;
        }

        add.mutate(input, {
          onSuccess: (note) => {
            void navigate({ to: "/notes/$id", params: { id: String(note.id) }, search: true });
          },
        });
      }}
      onCancel={() => {
        void navigate({ to: "/notes", search: true });
      }}
    />
  );
}
