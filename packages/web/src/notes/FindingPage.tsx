import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { FindingView, type FindingViewProps } from "./FindingView.tsx";
import { notesQueries } from "./queries.ts";
import { isOutdated } from "./snapshot.ts";

const route = getRouteApi("/notes/$id");

/** Resolves to a finding's note and `NoteView`'s callbacks, which `NotePage` passes down. */
export type FindingPageProps = Omit<FindingViewProps, "shortCode" | "snapshot" | "outdated">;

/**
 * Renders a finding's note in `FindingView`, with the short code and the newest snapshot of the
 * finding that the route's loader fetched. The snapshot is outdated when its `derived_version`
 * differs from the one in the route's `status`.
 */
export function FindingPage(props: FindingPageProps): React.JSX.Element {
  const { api, noteId, status } = route.useRouteContext();
  const { shortCode, snapshots } = useSuspenseQuery(notesQueries(api.trpc).finding(noteId)).data;
  const [newest] = snapshots;

  return (
    <FindingView
      {...props}
      outdated={isOutdated(newest, status.derivedVersion)}
      shortCode={shortCode}
      snapshot={newest}
    />
  );
}
