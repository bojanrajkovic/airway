import styles from "./EmptyState.module.css";

/**
 * Resolves to the heading and the explanation that an empty state shows. With `chart`, the heading
 * and the explanation are centered under a drawing of a dashed line, for a section whose chart has
 * no data yet.
 */
export type EmptyStateProps = { title: string; chart?: boolean; children: React.ReactNode };

/** Renders a short heading and explanation in an empty section. */
export function EmptyState({ title, chart = false, children }: EmptyStateProps): React.JSX.Element {
  return (
    <div className={chart ? styles.centered : styles.empty}>
      {chart ? (
        <svg aria-hidden="true" className={styles.drawing} viewBox="0 0 120 48">
          <line className={styles.baseline} x1="0" x2="120" y1="47" y2="47" />
          <polyline
            className={styles.line}
            points="2,36 16,31 30,37 44,22 58,27 72,14 86,24 100,10 118,17"
          />
        </svg>
      ) : null}
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.message}>{children}</p>
    </div>
  );
}
