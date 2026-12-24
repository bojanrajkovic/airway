import type { NoteVersions } from "@airway/contract/api/procedures";
import { createLink } from "@tanstack/react-router";
import { useState } from "react";
import type { z } from "zod";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { Button } from "../ui/aria/Button.tsx";
import { LinkButton } from "../ui/LinkButton.tsx";
import { BackLink } from "./BackLink.tsx";
import view from "./NoteView.module.css";
import type { NotesSearch } from "./params.ts";
import { VersionCarousel } from "./VersionCarousel.tsx";
import { VersionSlider } from "./VersionSlider.tsx";
import { VersionView } from "./VersionView.tsx";

const EditLink = createLink(LinkButton);

/** Resolves to a note's versions, newest first, and the function that closes the history. */
type NoteHistoryProps = { versions: NoteVersions; onClose: () => void };

/**
 * Renders a note's versions in place of the note, one at a time, starting with the latest. The person
 * moves between versions with a slider, or by swiping on a phone. "Edit from this version" opens the edit form with an earlier version's
 * values. The link is hidden for a
 * deleted note, because a note must be restored before anyone edits it.
 */
export function NoteHistory({ versions, onClose }: NoteHistoryProps): React.JSX.Element {
  const wide = useMediaQuery("(width >= 640px)");
  const [index, setIndex] = useState(versions.length - 1);
  const oldestFirst = versions.toReversed();
  const selected = oldestFirst[index] ?? versions[0];
  const { versionId } = selected;
  const { note } = versions[0];

  return (
    <article className={view.note}>
      <BackLink />
      {wide ? (
        <>
          <VersionSlider versions={oldestFirst} index={index} onChange={setIndex} />
          <VersionView version={selected} previous={oldestFirst[index - 1] ?? null} />
        </>
      ) : (
        <VersionCarousel versions={oldestFirst} index={index} onChange={setIndex} />
      )}
      <div className={view.actions}>
        <Button variant="secondary" onPress={onClose}>
          Close history
        </Button>
        {versionId === null || note.deletedAt !== null ? null : (
          <EditLink
            variant="secondary"
            to="/notes/$id/edit"
            params={{ id: String(note.id) }}
            search={(previous: z.infer<typeof NotesSearch>) => ({
              ...previous,
              version: versionId,
            })}
          >
            Edit from this version
          </EditLink>
        )}
      </div>
    </article>
  );
}
