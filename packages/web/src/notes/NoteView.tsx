import type { Note } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { createLink } from "@tanstack/react-router";
import { Button as PlainButton } from "react-aria-components/Button";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatDateLabel, formatTimeRange } from "../lib/format.ts";
import { Button } from "../ui/aria/Button.tsx";
import { Dialog, DialogTrigger, Heading } from "../ui/aria/Dialog.tsx";
import { Modal } from "../ui/aria/Modal.tsx";
import { LinkButton } from "../ui/LinkButton.tsx";
import { BackLink } from "./BackLink.tsx";
import { formatEditorLabel } from "./formatEditorLabel.ts";
import { formatNoteDate } from "./formatNoteDate.ts";
import { NoteBody } from "./NoteBody.tsx";
import styles from "./NoteView.module.css";

const EditLink = createLink(LinkButton);

/**
 * Resolves to the note that the page shows, as `notes.get` returns it, the callbacks for the
 * page's buttons, and whether a delete or restore is running.
 *
 * - `onDelete` runs when the person confirms the delete.
 * - `onRestore` runs when the person presses Restore on a deleted note.
 * - `onOpenHistory` runs when the person presses "edited by", which only an edited note has.
 * - `busy` is true while a delete or restore runs. While it's true, the buttons ignore presses.
 * - `actions` contains extra links and buttons for the row of buttons, or is null. `NoteView`
 *   renders them first in the row, for a deleted note too.
 * - `children` is the content that `NoteView` renders under the row of buttons, or null.
 */
export type NoteViewProps = {
  note: Note;
  onDelete: () => void;
  onRestore: () => void;
  onOpenHistory: () => void;
  busy: boolean;
  actions: React.ReactNode;
  children: React.ReactNode;
};

/** Returns the date of `instant` in `zone`, such as `Nov 12, 2026`. */
const dayIn = (instant: Temporal.Instant, zone: string): string =>
  formatDateLabel(instant.toZonedDateTimeISO(zone).toPlainDate(), true);

/**
 * Renders one note: the dates and category, the time range in home time, who added and edited the
 * note, and the Markdown text. A note has an Edit link and a Delete button. Delete opens a dialog
 * that asks before it deletes the note. A deleted note shows the day it was deleted and a Restore
 * button.
 */
export function NoteView({
  note,
  onDelete,
  onRestore,
  onOpenHistory,
  busy,
  actions,
  children,
}: NoteViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const author = formatAuthorLabel({
    email: note.authorEmail,
    name: note.authorName,
    channel: note.authorChannel,
  });
  const editorLabel = formatEditorLabel(note);
  const editor =
    note.updatedAt === null || editorLabel === null
      ? null
      : `edited by ${editorLabel} ${dayIn(note.updatedAt, zone)}`;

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
        {author} · added {dayIn(note.createdAt, zone)}
        {editor === null ? null : (
          <>
            {" · "}
            <PlainButton className={styles.history} onPress={onOpenHistory}>
              {editor}
            </PlainButton>
          </>
        )}
      </p>
      {note.deletedAt === null ? null : (
        <p className={styles.deleted}>This note was deleted on {dayIn(note.deletedAt, zone)}.</p>
      )}
      <div className={styles.body}>
        <NoteBody body={note.body} />
      </div>
      <div className={styles.actions}>
        {actions}
        {note.deletedAt === null ? (
          <>
            <EditLink
              variant="secondary"
              to="/notes/$id/edit"
              params={{ id: String(note.id) }}
              search
            >
              Edit
            </EditLink>
            <DialogTrigger>
              <span className={styles.delete}>
                <Button variant="secondary" isPending={busy}>
                  Delete
                </Button>
              </span>
              <Modal isDismissable>
                <Dialog>
                  {({ close }) => (
                    <>
                      <Heading slot="title">Delete this note?</Heading>
                      <p>
                        The note from {formatNoteDate(note)} disappears from airway and from agents.
                      </p>
                      <div className={styles.dialogButtons}>
                        <Button variant="secondary" onPress={close}>
                          Cancel
                        </Button>
                        <span className={styles.delete}>
                          <Button
                            variant="secondary"
                            onPress={() => {
                              close();
                              onDelete();
                            }}
                          >
                            Delete note
                          </Button>
                        </span>
                      </div>
                    </>
                  )}
                </Dialog>
              </Modal>
            </DialogTrigger>
          </>
        ) : (
          <Button variant="secondary" isPending={busy} onPress={onRestore}>
            Restore
          </Button>
        )}
      </div>
      {children}
    </article>
  );
}
