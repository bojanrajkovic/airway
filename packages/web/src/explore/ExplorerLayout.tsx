import { createLink } from "@tanstack/react-router";
import { Link } from "../ui/aria/Link.tsx";
import styles from "./ExplorerLayout.module.css";

const EditorLink = createLink(Link);

/**
 * Resolves to the content of the explorer's areas: the query editor, the row of actions under it,
 * the results, and the side panel.
 */
export type ExplorerLayoutProps = {
  editor: React.ReactNode;
  actions: React.ReactNode;
  results: React.ReactNode;
  panel: React.ReactNode;
};

/**
 * Renders the explorer page: a title row with the Builder and SQL links, then the editor, the
 * actions, and the results. At 1024 px and wider, the side panel is a column on the right.
 */
export function ExplorerLayout({
  editor,
  actions,
  results,
  panel,
}: ExplorerLayoutProps): React.JSX.Element {
  return (
    <div className={styles.layout}>
      <div className={styles.page}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>Explore</h1>
          <nav aria-label="Editor" className={styles.editors}>
            <EditorLink
              // Ignores `?q=`, so the link is current on a page with a query.
              activeOptions={{ exact: true, includeSearch: false }}
              className={styles.editor}
              to="/explore"
            >
              Builder
            </EditorLink>
            <EditorLink className={styles.editor} to="/explore/sql">
              SQL
            </EditorLink>
          </nav>
        </div>
        <div className={styles.editorArea}>{editor}</div>
        <div className={styles.actions}>{actions}</div>
        <div className={styles.results}>{results}</div>
      </div>
      <aside aria-label="Rows and history" className={styles.panel}>
        {panel}
      </aside>
    </div>
  );
}
