import type { NoteVersion } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatNoteDate } from "./formatNoteDate.ts";
import { formatSavedAt } from "./formatSavedAt.ts";
import { listFieldChanges } from "./listFieldChanges.ts";
import { NoteBody } from "./NoteBody.tsx";
import view from "./NoteView.module.css";
import styles from "./VersionView.module.css";

/** Resolves to a version and the version before it. `previous` is null for the original note. */
type VersionViewProps = { version: NoteVersion; previous: NoteVersion | null };

/** Renders one version of a note and marks what changed since `previous`. */
export function VersionView({
  version: { versionId, savedBy, savedAt, note },
  previous,
}: VersionViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const changes = previous === null ? [] : listFieldChanges(previous.note, note, zone);

  return (
    <div className={styles.version}>
      <div className={view.head}>
        <h1 className={view.title}>{formatNoteDate(note)}</h1>
        <span className={view.tag}>{note.category}</span>
      </div>
      {note.startsAt === null || note.endsAt === null ? null : (
        <p className={view.times}>{formatTimeRange(note.startsAt, note.endsAt, zone)}</p>
      )}
      <p className={view.byline}>
        {previous === null ? "added" : "edited"} by {formatAuthorLabel(savedBy)}{" "}
        {formatSavedAt(savedAt, zone, true)}
        {versionId === null ? " · latest" : null}
      </p>
      {changes.map(({ label, before, after }) => (
        <p key={label} className={styles.change}>
          {label}: <del>{before}</del> <ins>{after}</ins>
        </p>
      ))}
      <div className={view.body}>
        <NoteBody body={note.body} before={previous?.note.body ?? null} />
      </div>
    </div>
  );
}
