import type { Note } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import type { NoteCategory } from "@airway/contract/notes/values";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "../components/EmptyState.tsx";
import { CategoryFilter } from "./CategoryFilter.tsx";
import { formatNoteDate } from "./formatNoteDate.ts";
import { NoteBody } from "./NoteBody.tsx";

const TITLE = "text-xl font-semibold tracking-tight";

/** Resolves to the note fields that a row in the notes list shows. */
type ListedNote = Pick<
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
 * - `notes` contains every note, newest first.
 * - `categories` contains the categories that filter the list. When it's empty, the list shows every
 *   note.
 * - `onCategoriesChange` runs when the reader adds or removes a category.
 * - `detail` is the open child page, or null on `/notes` itself.
 */
type NotesViewProps = {
  notes: ListedNote[];
  categories: NoteCategory[];
  onCategoriesChange: (categories: NoteCategory[]) => void;
  detail: React.JSX.Element | null;
};

/**
 * Renders the notes list beside `detail`. The list has an Add note link, the category filter, and
 * one row per note, which links to that note. When `notes` is empty, the list shows an
 * empty state in place of the filter. At 1024 px and up, the list is a column on the left, and the right
 * side shows `detail`. When `detail` is null, the right side shows a hint if the list has a row.
 * Below 1024 px, the list hides while a child page is open.
 */
export function NotesView({
  notes,
  categories,
  onCategoriesChange,
  detail,
}: NotesViewProps): React.JSX.Element {
  const shown =
    categories.length === 0 ? notes : notes.filter((note) => categories.includes(note.category));
  const list =
    shown.length > 0 ? (
      <ul className="mt-1 border-t">
        {shown.map((note) => (
          <li key={note.id}>
            {/* At 1024 px and up, the open note's background extends past the text on both sides. */}
            <Link
              className="flex flex-col gap-1 border-b py-2 hover:bg-muted/50 aria-[current=page]:bg-muted lg:-mx-2 lg:px-2"
              to="/notes/$id"
              params={{ id: String(note.id) }}
              search
            >
              <span className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-sm font-medium">{formatNoteDate(note)}</span>
                <Badge variant="outline">{note.category}</Badge>
                <span className="grow text-end text-muted-foreground">
                  {formatAuthorLabel({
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
    ) : notes.length === 0 ? null : (
      <p className="mt-1 border-t py-3 text-muted-foreground">No notes match this filter.</p>
    );

  return (
    <div className="flex flex-col lg:flex-row lg:items-start">
      {/* Below 1024 px, an open note or form takes the whole width. */}
      <div
        className={cn(
          "flex-col lg:flex lg:w-100 lg:shrink-0 lg:pr-4",
          detail === null ? "flex" : "hidden",
        )}
      >
        <div className="flex items-center justify-between gap-3 pb-4">
          {/* An open child page renders the page's only <h1>. */}
          {detail === null ? <h1 className={TITLE}>Notes</h1> : <h2 className={TITLE}>Notes</h2>}
          <Link className={buttonVariants()} search to="/notes/new">
            Add note
          </Link>
        </div>
        {list === null ? (
          <div className="border-t">
            <EmptyState title="No notes yet">
              Notes record what happened on a night, such as a new mask or a cold. Add one here or
              from the waveform viewer.
            </EmptyState>
          </div>
        ) : (
          <>
            <CategoryFilter categories={categories} onChange={onCategoriesChange} />
            {list}
          </>
        )}
      </div>
      <div className="min-w-0 lg:flex-1 lg:self-stretch lg:border-l lg:pl-6">
        {detail ??
          (shown.length > 0 ? (
            <p className="hidden text-muted-foreground lg:block">
              Choose a note from the list, or add one.
            </p>
          ) : null)}
      </div>
    </div>
  );
}
