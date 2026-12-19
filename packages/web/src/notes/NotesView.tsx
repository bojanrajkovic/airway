import type { Note } from "@airway/contract/api/procedures";
import { authorLabel } from "@airway/contract/author";
import { valuesOf } from "@airway/contract/enum";
import { NoteCategory } from "@airway/contract/notes/values";
import { createLink, Link } from "@tanstack/react-router";
import { ToggleButton } from "react-aria-components/ToggleButton";
import { EmptyState } from "../ui/EmptyState.tsx";
import { LinkButton } from "../ui/LinkButton.tsx";
import { ToggleButtonGroup } from "../ui/aria/ToggleButtonGroup.tsx";
import { formatNoteDate } from "./formatNoteDate.ts";
import { NoteBody } from "./NoteBody.tsx";
import styles from "./NotesView.module.css";

const ALL = "all";
const AddLink = createLink(LinkButton);

/** Resolves to the note fields that a row in the notes list shows. */
export type ListedNote = Pick<
  Note,
  | "id"
  | "firstNight"
  | "lastNight"
  | "datePrecision"
  | "category"
  | "authorEmail"
  | "authorName"
  | "authorChannel"
  | "body"
>;

/**
 * Resolves to the notes page's data.
 *
 * - `notes` is the result of `notes.list` for `category`, newest first.
 * - `category` is the category that filters the list, or undefined for every note.
 * - `onCategoryChange` runs when the reader picks another category.
 * - `detail` is the open child page, or null on `/notes` itself.
 */
export type NotesViewProps = {
  notes: ListedNote[];
  category: NoteCategory | undefined;
  onCategoryChange: (category: NoteCategory | undefined) => void;
  detail: React.JSX.Element | null;
};

/**
 * Renders the notes list beside `detail`. The list has an Add note link, the category filter, and
 * one row per note, which links to that note. With no notes and no filter, the list shows an empty
 * state in place of the filter. At 1024 px and up, the list is a column on the left, and the right
 * side shows `detail`. When `detail` is null, the right side shows a hint if the list has a row.
 * Below 1024 px, the list hides while a child page is open.
 */
export function NotesView({
  notes,
  category,
  onCategoryChange,
  detail,
}: NotesViewProps): React.JSX.Element {
  const list =
    notes.length > 0 ? (
      <ul className={styles.rows}>
        {notes.map((note) => (
          <li key={note.id}>
            <Link className={styles.row} to="/notes/$id" params={{ id: String(note.id) }} search>
              <span className={styles.meta}>
                <span className={styles.date}>{formatNoteDate(note)}</span>
                <span className={styles.tag}>{note.category}</span>
                <span className={styles.author}>
                  {authorLabel({
                    email: note.authorEmail,
                    name: note.authorName,
                    channel: note.authorChannel,
                  })}
                </span>
              </span>
              <NoteBody body={note.body} excerpt />
            </Link>
          </li>
        ))}
      </ul>
    ) : category === undefined ? null : (
      <p className={styles.none}>No {category} notes.</p>
    );

  return (
    <div className={detail === null ? styles.page : `${styles.page} ${styles.detailOpen}`}>
      <div className={styles.list}>
        <div className={styles.head}>
          {/* An open child page renders the page's only <h1>. */}
          {detail === null ? (
            <h1 className={styles.title}>Notes</h1>
          ) : (
            <h2 className={styles.title}>Notes</h2>
          )}
          <AddLink search to="/notes/new" variant="primary">
            Add note
          </AddLink>
        </div>
        {list === null ? (
          <div className={styles.empty}>
            <EmptyState title="No notes yet">
              Notes record what happened on a night, such as a new mask or a cold.
            </EmptyState>
          </div>
        ) : (
          <>
            <ToggleButtonGroup
              aria-label="Category"
              className={styles.filter}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[category ?? ALL]}
              onSelectionChange={(keys) => {
                onCategoryChange(valuesOf(NoteCategory).find((one) => keys.has(one)));
              }}
            >
              <ToggleButton id={ALL} className={styles.option}>
                All
              </ToggleButton>
              {valuesOf(NoteCategory).map((one) => (
                <ToggleButton key={one} id={one} className={styles.option}>
                  {one}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            {list}
          </>
        )}
      </div>
      <div className={styles.detail}>
        {detail ??
          (notes.length > 0 ? (
            <p className={styles.hint}>Choose a note from the list, or add one.</p>
          ) : null)}
      </div>
    </div>
  );
}
