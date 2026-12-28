import type { NoteVersions } from "@airway/contract/api/procedures";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useState } from "react";
import type { z } from "zod";
import { Button, buttonVariants } from "@/components/ui/button";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { BackLink } from "./BackLink.tsx";
import type { NotesSearch } from "./params.ts";
import { VersionCarousel } from "./VersionCarousel.tsx";
import { VersionSlider } from "./VersionSlider.tsx";
import { VersionView } from "./VersionView.tsx";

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
    <article className="flex flex-col gap-2">
      <BackLink />
      {wide ? (
        <>
          <VersionSlider versions={oldestFirst} index={index} onChange={setIndex} />
          <VersionView version={selected} previous={oldestFirst[index - 1] ?? null} />
        </>
      ) : (
        <VersionCarousel versions={oldestFirst} index={index} onChange={setIndex} />
      )}
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <Button variant="outline" onClick={onClose}>
          Close history
        </Button>
        {versionId === null || note.deletedAt !== null ? null : (
          <Link
            className={cn(buttonVariants({ variant: "outline" }))}
            to="/notes/$id/edit"
            params={{ id: String(note.id) }}
            search={(previous: z.infer<typeof NotesSearch>) => ({
              ...previous,
              version: versionId,
            })}
          >
            Edit from this version
          </Link>
        )}
      </div>
    </article>
  );
}
