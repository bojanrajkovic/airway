import styles from "./EmptyState.module.css";

/** Resolves to the heading and the explanation that an empty state shows. */
export type EmptyStateProps = { title: string; children: React.ReactNode };

/** Renders a short heading and explanation in an empty section. */
export function EmptyState({ title, children }: EmptyStateProps): React.JSX.Element {
  return (
    <div className={styles.empty}>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.message}>{children}</p>
    </div>
  );
}
