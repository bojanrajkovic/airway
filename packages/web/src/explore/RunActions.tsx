import { Button } from "@/components/ui/button";

/**
 * Resolves to the state of a run that the view starts on Run and waits for: idle, running, or
 * failed with the server's message. The builder view waits only for the run of a draft over the
 * link limit, and the SQL view waits for every run.
 */
export type RunStatus =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "failed"; message: string };

/**
 * Resolves to whether the draft can run, whether it differs from the query that ran, the state of
 * the run that Run started, and the function that runs the draft. `canRun` is false for a blank
 * SQL statement.
 */
type RunActionsProps = {
  canRun: boolean;
  edited: boolean;
  status: RunStatus;
  onRun: () => void;
};

/**
 * Renders the Run button and its Shift+Enter hint, and "Edited, not run yet" when `edited` is
 * true. The button is disabled when `canRun` is false. While `status` is running, the button reads
 * "Running…" and is disabled. When `status` is failed, `RunActions` renders the server's message
 * beside the button.
 *
 * Below 640 px, `RunActions` hides the hint, and the button and the text become flex items of the
 * action row. "Edited, not run yet" and the error are each on their own line under the row's
 * buttons.
 */
export function RunActions({ canRun, edited, status, onRun }: RunActionsProps): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:contents">
      <Button disabled={!canRun || status.kind === "running"} onClick={onRun}>
        {status.kind === "running" ? "Running…" : "Run"}
      </Button>
      <span className="text-xs text-muted-foreground max-sm:hidden">or Shift+Enter</span>
      {edited ? (
        <span className="text-xs font-medium text-muted-foreground max-sm:order-1 max-sm:basis-full">
          Edited, not run yet
        </span>
      ) : null}
      {status.kind === "failed" ? (
        <span className="text-xs text-destructive max-sm:order-1 max-sm:basis-full">
          {status.message}
        </span>
      ) : null}
    </div>
  );
}
