import { Button } from "../ui/aria/Button.tsx";
import styles from "./RunActions.module.css";

/**
 * Resolves to whether the draft differs from the query that ran, and the function that runs the
 * draft.
 */
export type RunActionsProps = { edited: boolean; onRun: () => void };

/**
 * Renders the Run button and its Shift+Enter hint. When `edited` is true, it also renders "Edited,
 * not run yet".
 */
export function RunActions({ edited, onRun }: RunActionsProps): React.JSX.Element {
  return (
    <>
      <Button onPress={onRun}>Run</Button>
      <span className={styles.hint}>or Shift+Enter</span>
      {edited ? <span className={styles.edited}>Edited, not run yet</span> : null}
    </>
  );
}
