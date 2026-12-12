import { Link } from "@tanstack/react-router";
import styles from "./AddNoteLink.module.css";
import type { TimeRange } from "./extent.ts";

/**
 * Resolves to the night and the time range that the new note form starts with. `selected` is true
 * when the time range is the viewer's selection, and false when it's the stretch that the viewer
 * shows.
 */
export type AddNoteLinkProps = { night: Temporal.PlainDate; range: TimeRange; selected: boolean };

/**
 * Renders a link that looks like a button. The link opens `/notes/new` with the night and a time
 * range's two instants as search params, and the new note form starts with the night and the time
 * range filled in. The link reads "Add note for selection" when `selected` is true, and "Add note"
 * otherwise.
 */
export function AddNoteLink({ night, range, selected }: AddNoteLinkProps): React.JSX.Element {
  return (
    <Link
      className={`button-base ${styles.link}`}
      data-variant="primary"
      search={{ night: night.toString(), from: range.from.toString(), to: range.to.toString() }}
      to="/notes/new"
    >
      {selected ? "Add note for selection" : "Add note"}
    </Link>
  );
}
