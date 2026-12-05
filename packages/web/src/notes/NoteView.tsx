import type { Note } from "@airway/contract/api/procedures";
import { authorLabel, Channel } from "@airway/contract/author";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatTimeRange } from "../lib/format.ts";
import { BackLink } from "./BackLink.tsx";
import { formatNoteDate } from "./formatNoteDate.ts";
import { NoteBody } from "./NoteBody.tsx";
import styles from "./NoteView.module.css";

/** Resolves to the note that the page shows, as `notes.get` returns it. */
export type NoteViewProps = { note: Note };

/** Returns the date of `instant` in `zone`, such as `Nov 12, 2026`. */
const dayIn = (instant: Temporal.Instant, zone: string): string =>
  instant
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });

/**
 * Renders one note: the dates and category, the time range in home time, who added and edited the
 * note, and the Markdown text. For a deleted note, it also shows the day the note was deleted.
 */
export function NoteView({ note }: NoteViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const author = authorLabel({
    email: note.authorEmail,
    name: note.authorName,
    channel: note.authorChannel,
  });
  // Only the web app edits notes, so the editor's channel is always the web.
  const editor =
    note.updatedAt === null || note.updatedByName === null || note.updatedByEmail === null
      ? null
      : `edited by ${authorLabel({ email: note.updatedByEmail, name: note.updatedByName, channel: Channel.Web })} ${dayIn(note.updatedAt, zone)}`;

  return (
    <article className={styles.note}>
      <BackLink />
      <div className={styles.head}>
        <h1 className={styles.title}>{formatNoteDate(note)}</h1>
        <span className={styles.tag}>{note.category}</span>
      </div>
      {note.startsAt === null || note.endsAt === null ? null : (
        <p className={styles.times}>{formatTimeRange(note.startsAt, note.endsAt, zone)}</p>
      )}
      <p className={styles.byline}>
        {[author, `added ${dayIn(note.createdAt, zone)}`, editor]
          .filter((part) => part !== null)
          .join(" · ")}
      </p>
      {note.deletedAt === null ? null : (
        <p className={styles.deleted}>This note was deleted on {dayIn(note.deletedAt, zone)}.</p>
      )}
      <div className={styles.body}>
        <NoteBody body={note.body} />
      </div>
    </article>
  );
}
