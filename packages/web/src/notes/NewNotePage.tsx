import { getRouteApi } from "@tanstack/react-router";
import { getHttpStatus } from "../api/errors.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useAddNote } from "./mutations.ts";
import { NoteForm } from "./NoteForm.tsx";
import { buildNotePrefill } from "./prefill.ts";

const route = getRouteApi("/notes/new");

/**
 * Renders the form that adds a note. `buildNotePrefill` reads the form's starting values from the
 * address's `night`, `from`, and `to` search params. Saving calls `notes.add` and opens the new
 * note. When the server rejects a save with `BAD_REQUEST`, the form shows the server's message
 * above the buttons. The server writes that message for a person to read.
 */
export function NewNotePage(): React.JSX.Element {
  const { api } = route.useRouteContext();
  const { night, from, to } = route.useSearch();
  const navigate = route.useNavigate();
  const zone = useHomeZone();
  const add = useAddNote(api);
  const { error } = add;
  const { values, range, notice } = buildNotePrefill({ night, from, to }, zone);

  return (
    <NoteForm
      // The form reads its starting values once, so the key makes React build a new form when the
      // params change.
      key={[night, from, to].join(" ")}
      title="Add note"
      fields="all"
      storedRange={range}
      initial={values}
      notice={notice}
      pending={add.isPending}
      serverMessage={
        error === null
          ? null
          : getHttpStatus(error) === 400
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
