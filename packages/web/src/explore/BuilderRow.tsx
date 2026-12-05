import { useId } from "react";
import styles from "./BuilderRow.module.css";

/**
 * Resolves to a builder row's label and content. `children` receives the label's ID, so the row's
 * control can reference the label with `aria-labelledby`.
 */
export type BuilderRowProps = { label: string; children: (labelId: string) => React.ReactNode };

/** Renders a builder row with the label in a narrow column and the content beside it. */
export function BuilderRow({ label, children }: BuilderRowProps): React.JSX.Element {
  const labelId = useId();

  return (
    <div className={styles.row}>
      <span className={styles.label} id={labelId}>
        {label}
      </span>
      <div className={styles.content}>{children(labelId)}</div>
    </div>
  );
}
