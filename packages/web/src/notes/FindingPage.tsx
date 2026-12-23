import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { buildTrendMarkers } from "../trends/markers.ts";
import { FindingView, type FindingViewProps } from "./FindingView.tsx";
import { createNotesQueries } from "./queries.ts";
import { isOutdated } from "./snapshot.ts";

const route = getRouteApi("/notes/$id");

/** Resolves to a finding's note and `NoteView`'s callbacks, which `NotePage` passes down. */
type FindingPageProps = Omit<
  FindingViewProps,
  "shortCode" | "snapshot" | "outdated" | "markers" | "markersError"
>;

/**
 * Renders a finding's note in `FindingView`, with the short code and the newest snapshot of the
 * finding that the route's loader fetched. The snapshot is outdated when its `derived_version`
 * differs from the one in the route's `status`. `FindingPage` also loads the settings changes and other notes in the finding's nights, which the snapshot's charts mark.
 */
export function FindingPage(props: FindingPageProps): React.JSX.Element {
  const { api, noteId, status } = route.useRouteContext();
  const { shortCode, snapshots } = useSuspenseQuery(
    createNotesQueries(api.trpc).finding(noteId),
  ).data;
  const [newest] = snapshots;
  const { id, firstNight, lastNight } = props.note;
  const nights = { from: firstNight, to: lastNight ?? firstNight };
  const changes = useQuery(api.trpc.summary.settingsChanges.queryOptions(nights), api.queryClient);
  const notes = useQuery(api.trpc.notes.list.queryOptions(nights), api.queryClient);
  // The page already shows the finding's own note, so the charts mark only the other notes.
  const others = (notes.data ?? []).filter((note) => note.id !== id);

  return (
    <FindingView
      {...props}
      markers={buildTrendMarkers(changes.data ?? [], others)}
      markersError={(changes.error ?? notes.error)?.message ?? null}
      outdated={isOutdated(newest, status.derivedVersion)}
      shortCode={shortCode}
      snapshot={newest}
    />
  );
}
