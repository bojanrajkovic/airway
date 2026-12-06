import { Button } from "../ui/aria/Button.tsx";
import styles from "./RunActions.module.css";

/**
 * Resolves to the state of the run that Run starts for a draft over the link limit: idle, running,
 * or failed with the server's message.
 */
export type RunStatus =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "failed"; message: string };

/**
 * Resolves to whether the draft differs from the query that ran, the state of the run for a draft
 * over the link limit, and the function that runs the draft.
 */
export type RunActionsProps = { edited: boolean; status: RunStatus; onRun: () => void };

/**
 * Renders the Run button and its Shift+Enter hint. When `edited` is true, it also renders "Edited,
 * not run yet". While `status` is running, the button reads "Running…" and is disabled. When
 * `status` is failed, it renders the server's message beside the button.
 */
export function RunActions({ edited, status, onRun }: RunActionsProps): React.JSX.Element {
  return (
    <div className={styles.run}>
      <Button isDisabled={status.kind === "running"} onPress={onRun}>
        {status.kind === "running" ? "Running…" : "Run"}
      </Button>
      <span className={styles.hint}>or Shift+Enter</span>
      {edited ? <span className={styles.edited}>Edited, not run yet</span> : null}
      {status.kind === "failed" ? <span className={styles.error}>{status.message}</span> : null}
    </div>
  );
}
