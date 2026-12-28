import type { Note } from "@airway/contract/api/procedures";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatEditorLabel } from "./formatEditorLabel.ts";
import { listFieldChanges } from "./listFieldChanges.ts";

/** Resolves to the note as the form loaded it, and the note as someone else later saved it. */
type NoteConflictProps = { loaded: Note; stored: Note };

/**
 * Tells the person that someone changed the note while they edited it, and lists the stored value
 * of each field that differs from `loaded`. It shows the body as Markdown source so the person can
 * copy from the body into their own text.
 */
export function NoteConflict({ loaded, stored }: NoteConflictProps): React.JSX.Element {
  const zone = useHomeZone();
  const changes = [
    ...listFieldChanges(loaded, stored, zone),
    ...(loaded.body === stored.body ? [] : [{ label: "Body", after: stored.body }]),
  ];

  return (
    <>
      {formatEditorLabel(stored) ?? "Someone"} changed this note after you opened it. If you save
      again, your changes replace theirs in any field that you both changed. Cancel discards your
      edit.
      <dl className="mt-2 flex flex-col gap-2 text-foreground">
        {changes.map(({ label, after }) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{after}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
