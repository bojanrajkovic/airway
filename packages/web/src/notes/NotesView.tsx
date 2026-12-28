import type { Note } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { isOneOf, valuesOf } from "@airway/contract/enum";
import { NoteCategory } from "@airway/contract/notes/values";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState } from "../components/EmptyState.tsx";
import { formatNoteDate } from "./formatNoteDate.ts";
import { NoteBody } from "./NoteBody.tsx";

const ALL = "all";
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
 * - `notes` is the result of `notes.list` for `category`, newest first.
 * - `category` is the category that filters the list, or undefined for every note.
 * - `onCategoryChange` runs when the reader picks another category.
 * - `detail` is the open child page, or null on `/notes` itself.
 */
type NotesViewProps = {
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
      <ul className="mt-1 border-t">
        {notes.map((note) => (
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
    ) : category === undefined ? null : (
      <p className="mt-1 border-t py-3 text-muted-foreground">No {category} notes.</p>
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
            <ToggleGroup
              aria-label="Category"
              className="flex-wrap"
              onValueChange={([picked]) => {
                // A press on the pressed toggle empties the value. The filter always has one category
                // picked, so the handler ignores an empty value.
                if (picked !== undefined) {
                  onCategoryChange(isOneOf(valuesOf(NoteCategory), picked) ? picked : undefined);
                }
              }}
              size="sm"
              value={[category ?? ALL]}
              variant="outline"
            >
              <ToggleGroupItem value={ALL}>All</ToggleGroupItem>
              {valuesOf(NoteCategory).map((one) => (
                <ToggleGroupItem key={one} value={one}>
                  {one}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {list}
          </>
        )}
      </div>
      <div className="min-w-0 lg:flex-1 lg:self-stretch lg:border-l lg:pl-6">
        {detail ??
          (notes.length > 0 ? (
            <p className="hidden text-muted-foreground lg:block">
              Choose a note from the list, or add one.
            </p>
          ) : null)}
      </div>
    </div>
  );
}
