import styles from "./SqlStatement.module.css";

/** Resolves to `SqlStatement`'s props, whose `text` is the SQL statement that a short link stores. */
export type SqlStatementProps = { text: string };

/** Renders a short link's SQL statement as read-only text, because the explorer can't run SQL yet. */
export function SqlStatement({ text }: SqlStatementProps): React.JSX.Element {
  return (
    <figure className={styles.statement}>
      <figcaption className={styles.caption}>
        This link stores a SQL statement. The explorer can’t run SQL yet, so the statement shows
        here as text.
      </figcaption>
      <pre className={styles.sql}>{text}</pre>
    </figure>
  );
}
