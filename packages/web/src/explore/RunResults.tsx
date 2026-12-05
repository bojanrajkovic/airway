import type { QuerySpec } from "@airway/contract/query/spec";
import { useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { httpStatus } from "../api/errors.ts";
import { Button } from "../ui/aria/Button.tsx";
import { allGroupsOptions, runOptions } from "./queries.ts";
import { Results } from "./Results.tsx";
import styles from "./RunResults.module.css";

/** Resolves to the query that the results area runs and shows. */
export type RunResultsProps = { spec: QuerySpec };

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
 * shows the results, and a line under them when the "All groups" row didn't load.
 */
export function RunResults({ spec }: RunResultsProps): React.JSX.Element {
  const { api } = useRouteContext({ from: "__root__" });
  const run = useQuery(runOptions(api, spec), api.queryClient);
  const allGroups = useQuery(allGroupsOptions(api, spec), api.queryClient);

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
        ranAt={Temporal.Instant.fromEpochMilliseconds(run.dataUpdatedAt)}
        result={run.data}
        spec={spec}
      />
      {allGroups.isError ? (
        <p className={styles.message}>
          Couldn’t load the “All groups” row: {errorText(allGroups.error)}
        </p>
      ) : null}
    </>
  );
}
