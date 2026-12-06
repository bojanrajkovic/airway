import type { QuerySpec } from "@airway/contract/query/spec";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { httpStatus } from "../api/errors.ts";
import { trendMarkers } from "../trends/markers.ts";
import { Button } from "../ui/aria/Button.tsx";
import { allGroupsOptions, runOptions } from "./queries.ts";
import { Results } from "./Results.tsx";
import styles from "./RunResults.module.css";
import type { Selection } from "./selection.ts";

/**
 * Resolves to the query that the results area runs and shows, the selected group and bucket, and
 * the function that receives a new selection.
 */
export type RunResultsProps = {
  spec: QuerySpec;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
};

/**
 * Returns "Your account can’t run queries." for a 403, and the error's message for any other
 * failed request.
 */
function errorText(error: unknown): string {
  if (httpStatus(error) === 403) {
    return "Your account can’t run queries.";
  }

  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs `spec` and renders the results area. While the query runs, the area shows "Running the
 * query…". When the run fails, it shows the server's error and a "Try again" button. Otherwise it
 * shows the results. When the run finishes, `RunResults` loads the settings changes and notes for
 * the result's nights and passes them to the charts as markers. When the "All groups" row or the
 * markers fail to load, a line under the results shows the error.
 */
export function RunResults({ spec, selection, onSelect }: RunResultsProps): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const run = useQuery(runOptions(api, spec), api.queryClient);
  const allGroups = useQuery(allGroupsOptions(api, spec), api.queryClient);
  const nights = run.data === undefined ? skipToken : run.data.nights;
  const changes = useQuery(api.trpc.summary.settingsChanges.queryOptions(nights), api.queryClient);
  const notes = useQuery(api.trpc.notes.list.queryOptions(nights), api.queryClient);
  const markersError = changes.error ?? notes.error;

  if (run.isPending) {
    return (
      <p aria-busy="true" aria-live="polite" className={styles.running}>
        Running the query…
      </p>
    );
  }

  if (run.isError) {
    return (
      <div className={styles.error} role="alert">
        <h2 className={styles.title}>Couldn’t run the query</h2>
        <p className={styles.message}>The server sent this error:</p>
        <pre className={styles.detail}>{errorText(run.error)}</pre>
        <Button
          onPress={() => {
            void run.refetch();
          }}
          variant="secondary"
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <>
      <Results
        allGroups={allGroups.data?.groups[0]?.totals ?? null}
        markers={trendMarkers(changes.data ?? [], notes.data ?? [])}
        onSelect={onSelect}
        ranAt={Temporal.Instant.fromEpochMilliseconds(run.dataUpdatedAt)}
        result={run.data}
        selection={selection}
        spec={spec}
      />
      {allGroups.isError ? (
        <p className={styles.message}>
          Couldn’t load the “All groups” row: {errorText(allGroups.error)}
        </p>
      ) : null}
      {markersError === null ? null : (
        <p className={styles.message}>
          Couldn’t load the settings changes and notes for the charts: {errorText(markersError)}
        </p>
      )}
    </>
  );
}
