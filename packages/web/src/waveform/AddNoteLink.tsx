import { Link } from "@tanstack/react-router";
import styles from "./AddNoteLink.module.css";
import type { TimeRange } from "./extent.ts";

/** Resolves to the night and the stretch that the new note form starts with. */
export type AddNoteLinkProps = { night: Temporal.PlainDate; range: TimeRange };

/**
 * Renders the "Add note" link, which looks like a button. The link opens `/notes/new` with the
 * night and the stretch's two instants as search params. The new note form starts with the night
 * and the stretch filled in.
 */
export function AddNoteLink({ night, range }: AddNoteLinkProps): React.JSX.Element {
  return (
    <Link
      className={`button-base ${styles.link}`}
      data-variant="primary"
      search={{ night: night.toString(), from: range.from.toString(), to: range.to.toString() }}
      to="/notes/new"
    >
      Add note
    </Link>
  );
}
