import type { QuerySpec } from "@airway/contract/query/spec";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { buildTrendMarkers } from "../trends/markers.ts";
import { buildAllGroupsOptions, formatErrorText, rerun, buildRunOptions } from "./queries.ts";
import { Results } from "./Results.tsx";
import styles from "./RunResults.module.css";
import { RunState } from "./RunState.tsx";
import type { Selection } from "./selection.ts";

/**
 * Resolves to the query that the results area runs and shows, the selected group and bucket, and
 * the function that receives a new selection.
 */
type RunResultsProps = {
  spec: QuerySpec;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
};

/**
 * Runs `spec` and renders the results area inside `RunState`, which shows the run's progress and
 * errors. When the run finishes, `RunResults` shows the results. It loads the settings changes and
 * notes for the result's nights and passes them to the charts as markers. When the "All groups" row
 * or the markers fail to load, a line under the results shows the error.
 */
export function RunResults({ spec, selection, onSelect }: RunResultsProps): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const run = useQuery(buildRunOptions(api, spec), api.queryClient);
  const allGroups = useQuery(buildAllGroupsOptions(api, spec), api.queryClient);
  const nights = run.data === undefined ? skipToken : run.data.nights;
  const changes = useQuery(api.trpc.summary.settingsChanges.queryOptions(nights), api.queryClient);
  const notes = useQuery(api.trpc.notes.list.queryOptions(nights), api.queryClient);
  const markersError = changes.error ?? notes.error;

  return (
    <RunState
      noun="query"
      onRetry={() => {
        rerun(api, spec);
      }}
      run={run}
    >
      {(result) => (
        <>
          <Results
            allGroups={allGroups.data?.groups[0]?.totals ?? null}
            markers={buildTrendMarkers(changes.data ?? [], notes.data ?? [])}
            onSelect={onSelect}
            ranAt={Temporal.Instant.fromEpochMilliseconds(run.dataUpdatedAt)}
            result={result}
            selection={selection}
            spec={spec}
          />
          {allGroups.isError ? (
            <p className={styles.message}>
              Couldn’t load the “All groups” row: {formatErrorText(allGroups.error)}
            </p>
          ) : null}
          {markersError === null ? null : (
            <p className={styles.message}>
              Couldn’t load the settings changes and notes for the charts:{" "}
              {formatErrorText(markersError)}
            </p>
          )}
        </>
      )}
    </RunState>
  );
}
