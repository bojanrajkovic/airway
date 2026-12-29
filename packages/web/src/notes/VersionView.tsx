import type { NoteVersion } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatTimeRange } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatNoteDate } from "./formatNoteDate.ts";
import { formatSavedAt } from "./formatSavedAt.ts";
import { listFieldChanges } from "./listFieldChanges.ts";
import { NoteBody } from "./NoteBody.tsx";

/** Resolves to a version and the version before it. `previous` is null for the original note. */
type VersionViewProps = { version: NoteVersion; previous: NoteVersion | null };

/** Renders one version of a note in a card and marks what changed since `previous`. */
export function VersionView({
  version: { versionId, savedBy, savedAt, note },
  previous,
}: VersionViewProps): React.JSX.Element {
  const zone = useHomeZone();
  const changes = previous === null ? [] : listFieldChanges(previous.note, note, zone);

  return (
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
          {previous === null ? "added" : "edited"} by {formatAuthorLabel(savedBy)}{" "}
          {formatSavedAt(savedAt, zone, true)}
          {versionId === null ? " · latest" : null}
        </p>
        {changes.map(({ label, before, after }) => (
          <p
            key={label}
            className="[&_del]:text-muted-foreground [&_ins]:bg-muted [&_ins]:underline-offset-[3px]"
          >
            {label}: <del>{before}</del> <ins>{after}</ins>
          </p>
        ))}
      </CardHeader>
      <CardContent>
        <NoteBody body={note.body} before={previous?.note.body ?? null} />
      </CardContent>
    </Card>
  );
}
