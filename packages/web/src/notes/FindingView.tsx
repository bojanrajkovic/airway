import type { Snapshot } from "@airway/contract/api/procedures";
import { createLink } from "@tanstack/react-router";
import type { Marker } from "../charts/markers.ts";
import { Button } from "../ui/aria/Button.tsx";
import { CopyMessage } from "../ui/CopyMessage.tsx";
import { LinkButton } from "../ui/LinkButton.tsx";
import { useCopyLink } from "../ui/useCopyLink.ts";
import { NoteView, type NoteViewProps } from "./NoteView.tsx";
import styles from "./NoteView.module.css";
import { SnapshotResults } from "./SnapshotResults.tsx";

const ExplorerLink = createLink(LinkButton);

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
          <ExplorerLink variant="secondary" to="/s/$code" params={{ code: shortCode }}>
            Open in explorer
          </ExplorerLink>
          <CopyMessage message={message}>
            <Button
              variant="secondary"
              onPress={() => {
                copy(`${window.location.origin}/notes/${String(noteView.note.id)}`);
              }}
            >
              Copy link
            </Button>
          </CopyMessage>
        </>
      }
    >
      <div className={styles.snapshot}>
        <SnapshotResults markers={markers} outdated={outdated} snapshot={snapshot} />
        {markersError === null ? null : (
          <p className={styles.markersError}>
            Couldn’t load the settings changes and notes for the charts: {markersError}
          </p>
        )}
      </div>
    </NoteView>
  );
}
