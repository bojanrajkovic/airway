import styles from "./Tile.module.css";

/**
 * Resolves to the props of a tile's top row. `rule` is the muted label after the title, such as the
 * combining-rule label, or null to show the title alone. `children` goes on the right.
 */
export type TileHeadProps = { title: string; rule: string | null; children: React.ReactNode };

/**
 * Renders a tile's top row: the title and the muted label on the left, and `children` on
 * the right.
 */
export function TileHead({ title, rule, children }: TileHeadProps): React.JSX.Element {
  return (
    <div className={styles.head}>
      <span>
        <span className={styles.title}>{title}</span>
        {rule === null ? null : <span className={styles.muted}> · {rule}</span>}
      </span>
      {children}
    </div>
  );
}
