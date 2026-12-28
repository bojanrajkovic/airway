import type { UseQueryResult } from "@tanstack/react-query";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatErrorText } from "./queries.ts";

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
    <Button disabled={run.isFetching} onClick={onRetry} variant="outline">
      Try again
    </Button>
  );

  if (run.data === undefined) {
    return run.error === null ? (
      <p aria-busy="true" aria-live="polite" className="py-6 text-muted-foreground">
        Running the {noun}…
      </p>
    ) : (
      <div className="flex max-w-3xl flex-col items-start gap-2" role="alert">
        <h2 className="font-medium">Couldn’t run the {noun}</h2>
        <p>The server sent this error:</p>
        <pre className="w-full rounded-lg bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
          {formatErrorText(run.error)}
        </pre>
        {again}
      </div>
    );
  }

  return (
    <>
      {run.error === null ? null : (
        <Alert
          // The description uses the full `destructive` color, because the stock 90% tint is below
          // the contrast minimum.
          className="mb-3 has-data-[slot=alert-action]:pr-28 *:data-[slot=alert-description]:text-destructive"
          variant="destructive"
        >
          <AlertTitle>Couldn’t run the {noun} again.</AlertTitle>
          {/* Keeps the line breaks of an error that Postgres writes on several lines. */}
          <AlertDescription className="wrap-anywhere whitespace-pre-wrap">
            {formatErrorText(run.error)}
          </AlertDescription>
          <AlertAction>{again}</AlertAction>
        </Alert>
      )}
      {children(run.data)}
    </>
  );
}
