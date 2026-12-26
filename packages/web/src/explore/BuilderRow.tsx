import { useId } from "react";
import styles from "./BuilderRow.module.css";

/**
 * Resolves to a builder row's label and content. `children` receives the label's ID, so the row's
 * control can reference the label with `aria-labelledby`. `ref` receives the row's element.
 */
type BuilderRowProps = {
  label: string;
  children: (labelId: string) => React.ReactNode;
  ref?: React.Ref<HTMLDivElement> | undefined;
};

/** Renders a builder row with the label in a narrow column and the content beside it. */
export function BuilderRow({ label, children, ref }: BuilderRowProps): React.JSX.Element {
  const labelId = useId();

  return (
    <div className={styles.row} ref={ref}>
      <span className={styles.label} id={labelId}>
        {label}
      </span>
      <div className={styles.content}>{children(labelId)}</div>
    </div>
  );
}
