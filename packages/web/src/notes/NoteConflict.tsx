import type { Note } from "@airway/contract/api/procedures";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatEditorLabel } from "./formatEditorLabel.ts";
import { formatNoteDate } from "./formatNoteDate.ts";
import styles from "./NoteConflict.module.css";

/** Resolves to the note as the form loaded it, and the note as someone else later saved it. */
type NoteConflictProps = { loaded: Note; stored: Note };

const formatTimes = ({ startsAt, endsAt }: Note, zone: string): string =>
  startsAt === null || endsAt === null ? "None" : formatTimeRange(startsAt, endsAt, zone);

/**
 * Tells the person that someone changed the note while they edited it, and lists the stored value
 * of each field that differs from `loaded`. It shows the body as Markdown source so the person can
 * copy from the body into their own text.
 */
export function NoteConflict({ loaded, stored }: NoteConflictProps): React.JSX.Element {
  const zone = useHomeZone();
  const changes = [
    { label: "Nights", before: formatNoteDate(loaded), after: formatNoteDate(stored) },
    { label: "Time range", before: formatTimes(loaded, zone), after: formatTimes(stored, zone) },
    { label: "Category", before: loaded.category, after: stored.category },
    { label: "Body", before: loaded.body, after: stored.body },
  ].filter(({ before, after }) => before !== after);

  return (
    <>
      {formatEditorLabel(stored) ?? "Someone"} changed this note after you opened it. If you save
      again, your changes replace theirs in any field that you both changed. Cancel discards your
      edit.
      <dl className={styles.changes}>
        {changes.map(({ label, after }) => (
          <div key={label}>
            <dt className={styles.label}>{label}</dt>
            <dd className={styles.value}>{after}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
