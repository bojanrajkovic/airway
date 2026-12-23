import type { UseQueryResult } from "@tanstack/react-query";
import { Button } from "../ui/aria/Button.tsx";
import { formatErrorText } from "./queries.ts";
import styles from "./RunState.module.css";

/**
 * Resolves to the `useQuery` result of a run, whether the messages say "query" or "statement", the
 * function that "Try again" calls, and the function that renders the run's result.
 */
type RunStateProps<Data> = {
  run: Pick<UseQueryResult<Data>, "data" | "error" | "isFetching">;
  noun: "query" | "statement";
  onRetry: () => void;
  children: (data: Data) => React.ReactNode;
};

/**
 * Renders the results area for a run:
 *
 * - Until the first result arrives, it shows "Running the query…".
 * - When the first run fails, it shows the server's error and a "Try again" button.
 * - When a later run fails, it keeps the last result on screen. Above the result, it shows
 *   "Couldn’t run the query again.", the server's error, and "Try again".
 * - Otherwise it renders `children` with the result.
 *
 * "Try again" calls `onRetry`, and is disabled while the query runs.
 */
export function RunState<Data>({
  run,
  noun,
  onRetry,
  children,
}: RunStateProps<Data>): React.ReactNode {
  const again = (
    <Button isDisabled={run.isFetching} onPress={onRetry} variant="secondary">
      Try again
    </Button>
  );

  if (run.data === undefined) {
    return run.error === null ? (
      <p aria-busy="true" aria-live="polite" className={styles.running}>
        Running the {noun}…
      </p>
    ) : (
      <div className={styles.error} role="alert">
        <h2 className={styles.title}>Couldn’t run the {noun}</h2>
        <p className={styles.message}>The server sent this error:</p>
        <pre className={styles.detail}>{formatErrorText(run.error)}</pre>
        {again}
      </div>
    );
  }

  return (
    <>
      {run.error === null ? null : (
        <div className={styles.again} role="alert">
          <p className={styles.message}>
            <strong>Couldn’t run the {noun} again.</strong>{" "}
            <span className={styles.reason}>{formatErrorText(run.error)}</span>
          </p>
          {again}
        </div>
      )}
      {children(run.data)}
    </>
  );
}
