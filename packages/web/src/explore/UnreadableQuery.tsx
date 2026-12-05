import type { BadExploreQuery } from "@airway/contract/query/link";
import { createLink } from "@tanstack/react-router";
import { useId } from "react";
import { Link } from "../ui/aria/Link.tsx";
import styles from "./UnreadableQuery.module.css";

const RouterLink = createLink(Link);

/**
 * Renders the panel for a link whose query airway can't read. The panel lists each issue, shows
 * the query text from the link, and links to a new query.
 */
export function UnreadableQuery({ raw, issues }: BadExploreQuery): React.JSX.Element {
  const titleId = useId();

  return (
    <section aria-labelledby={titleId} className={styles.panel} role="alert">
      <h2 className={styles.title} id={titleId}>
        This link’s query can’t be read
      </h2>
      <p className={styles.message}>airway couldn’t read this link’s query, so nothing ran.</p>
      <div className={styles.problems}>
        <h3 className={styles.label}>Problems</h3>
        <ul className={styles.issues}>
          {issues.map(({ path, message }) => (
            <li className={styles.issue} key={`${path}:${message}`}>
              {path === "" ? null : <code>{path}</code>} {message}
            </li>
          ))}
        </ul>
      </div>
      <figure className={styles.written}>
        <figcaption className={styles.label}>The link’s query, as written</figcaption>
        <pre className={styles.raw}>{raw}</pre>
      </figure>
      <div className={styles.actions}>
        <RouterLink className={styles.start} to="/explore">
          Start a new query
        </RouterLink>
      </div>
    </section>
  );
}
