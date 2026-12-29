import type { Note } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatDateLabel, formatDayTime, formatTimeAgo, formatTimeRange } from "../lib/format.ts";
import { BackLink } from "./BackLink.tsx";
import { formatEditorLabel } from "./formatEditorLabel.ts";
import { formatNoteDate } from "./formatNoteDate.ts";
import { NoteBody } from "./NoteBody.tsx";

/**
 * Resolves to the note that the page shows, as `notes.get` returns it, the callbacks for the
 * page's buttons, and whether a delete or restore is running.
 *
 * - `onDelete` runs when the person confirms the delete.
 * - `onRestore` runs when the person presses Restore on a deleted note.
 * - `onOpenHistory` runs when the person presses "edited by", which only an edited note has.
 * - `busy` is true while a delete or restore runs. While it's true, Delete or Restore shows a
 *   spinner and is disabled.
 * - `actions` contains extra links and buttons for the row of buttons, or is null. `NoteView`
 *   renders them first in the row, for a deleted note too.
 * - `children` is the content that `NoteView` renders under the note's card, or null.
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
 * Renders one note in a card: the dates and category, the time range in home time, who added and edited the
 * note, and the Markdown text. The time since the note was added appears as text such as
 * `2 months ago`, and its tooltip shows the full date and time. A note has an Edit link and a
 * Delete button. Delete opens a dialog that asks before it deletes the note. A deleted note shows
 * the day it was deleted and a Restore button.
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
  const [confirming, setConfirming] = useState(false);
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
    <article className="flex flex-col gap-4">
      <BackLink />
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{formatNoteDate(note)}</h1>
            <Badge variant="outline">{note.category}</Badge>
          </div>
          {note.startsAt === null || note.endsAt === null ? null : (
            <p>{formatTimeRange(note.startsAt, note.endsAt, zone)}</p>
          )}
          <p className="text-xs text-muted-foreground">
            {author} · added{" "}
            <time
              dateTime={note.createdAt.toString()}
              title={formatDayTime(note.createdAt, zone, true)}
            >
              {formatTimeAgo(note.createdAt, Temporal.Now.instant(), zone)}
            </time>
            {editor === null ? null : (
              <>
                {" · "}
                <Button
                  className="h-auto p-0 text-xs font-normal text-muted-foreground underline"
                  onClick={onOpenHistory}
                  variant="link"
                >
                  {editor}
                </Button>
              </>
            )}
          </p>
          {note.deletedAt === null ? null : (
            <p className="font-medium">This note was deleted on {dayIn(note.deletedAt, zone)}.</p>
          )}
        </CardHeader>
        <CardContent>
          <NoteBody body={note.body} />
        </CardContent>
        <CardFooter className="flex-wrap gap-2">
          {actions}
          {note.deletedAt === null ? (
            <>
              <Link
                className={cn(buttonVariants({ variant: "outline" }))}
                to="/notes/$id/edit"
                params={{ id: String(note.id) }}
                search
              >
                Edit
              </Link>
              <AlertDialog onOpenChange={setConfirming} open={confirming}>
                <AlertDialogTrigger
                  render={<Button className="text-destructive" disabled={busy} variant="outline" />}
                >
                  {busy ? <Spinner /> : null}
                  Delete
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this note?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The note from {formatNoteDate(note)} disappears from airway and from agents.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      className="text-destructive"
                      onClick={() => {
                        setConfirming(false);
                        onDelete();
                      }}
                      variant="outline"
                    >
                      Delete note
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <Button disabled={busy} onClick={onRestore} variant="outline">
              {busy ? <Spinner /> : null}
              Restore
            </Button>
          )}
        </CardFooter>
      </Card>
      {children}
    </article>
  );
}
