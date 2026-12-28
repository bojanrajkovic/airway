import type { Snapshot } from "@airway/contract/api/procedures";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import type { Marker } from "../charts/markers.ts";
import { CopyMessage } from "../components/CopyMessage.tsx";
import { useCopyLink } from "../components/useCopyLink.ts";
import { NoteView, type NoteViewProps } from "./NoteView.tsx";
import { SnapshotResults } from "./SnapshotResults.tsx";

/**
 * Resolves to a finding's note with `NoteView`'s callbacks, the short code of the finding's query,
 * the snapshot that the page shows, and whether that snapshot is outdated. `markers` are the other
 * settings changes and notes in the finding's nights, and `markersError` is the error message when they fail to load, or null.
 */
export type FindingViewProps = Omit<NoteViewProps, "actions" | "children"> & {
  shortCode: string;
  snapshot: Snapshot;
  outdated: boolean;
  markers: Marker[];
  markersError: string | null;
};

/**
 * Renders a finding's note in `NoteView`, and adds two controls and the snapshot:
 *
 * - "Open in explorer" links to `/s/$code`, the short link of the finding's query.
 * - "Copy link" copies this page's address, and the message from `useCopyLink` shows beside it.
 * - `SnapshotResults` renders `snapshot` under the row of buttons, with the "Outdated." banner
 *   when `outdated` is true, and its charts mark `markers`. When `markersError` isn't null, a line
 *   under the snapshot shows it.
 *
 * `FindingView` renders all three for a deleted finding too.
 */
export function FindingView({
  shortCode,
  snapshot,
  outdated,
  markers,
  markersError,
  ...noteView
}: FindingViewProps): React.JSX.Element {
  const { message, copy } = useCopyLink();

  return (
    <NoteView
      {...noteView}
      actions={
        <>
          <Link
            className={cn(buttonVariants({ variant: "outline" }))}
            to="/s/$code"
            params={{ code: shortCode }}
          >
            Open in explorer
          </Link>
          <CopyMessage message={message}>
            <Button
              variant="outline"
              onClick={() => {
                copy(`${window.location.origin}/notes/${String(noteView.note.id)}`);
              }}
            >
              Copy link
            </Button>
          </CopyMessage>
        </>
      }
    >
      {/* The rule separates the row of buttons from the snapshot. */}
      <div className="mt-3 border-t pt-2">
        <SnapshotResults markers={markers} outdated={outdated} snapshot={snapshot} />
        {markersError === null ? null : (
          <p className="mt-2">
            Couldn’t load the settings changes and notes for the charts: {markersError}
          </p>
        )}
      </div>
    </NoteView>
  );
}
