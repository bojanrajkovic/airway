import { Button } from "../ui/aria/Button.tsx";
import styles from "./RunActions.module.css";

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
export type RunActionsProps = {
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
 */
export function RunActions({ canRun, edited, status, onRun }: RunActionsProps): React.JSX.Element {
  return (
    <div className={styles.run}>
      <Button isDisabled={!canRun || status.kind === "running"} onPress={onRun}>
        {status.kind === "running" ? "Running…" : "Run"}
      </Button>
      <span className={styles.hint}>or Shift+Enter</span>
      {edited ? <span className={styles.edited}>Edited, not run yet</span> : null}
      {status.kind === "failed" ? <span className={styles.error}>{status.message}</span> : null}
    </div>
  );
}
