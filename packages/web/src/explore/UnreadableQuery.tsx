import type { BadExploreQuery } from "@airway/contract/query/link";
import { createLink } from "@tanstack/react-router";
import { useId } from "react";
import { Button } from "../ui/aria/Button.tsx";
import { LinkButton } from "../ui/LinkButton.tsx";
import { useCopyLink } from "../ui/useCopyLink.ts";
import styles from "./UnreadableQuery.module.css";

const RouterLink = createLink(LinkButton);

/**
 * Renders the panel for a link whose query airway can't read. The panel lists each issue, shows
 * the query text from the link, links to a new query, and has a button that copies the query text.
 */
export function UnreadableQuery({
  raw,
  issues,
}: Pick<BadExploreQuery, "raw" | "issues">): React.JSX.Element {
  const titleId = useId();
  const { message, copy } = useCopyLink({
    copied: "Query text copied",
    failed: "Couldn’t copy the query text",
  });

  return (
    <section aria-labelledby={titleId} className={styles.panel} role="alert">
      <h2 className={styles.title} id={titleId}>
        Couldn’t read this link
      </h2>
      <p className={styles.message}>
        The query in this link has problems, so airway didn’t run it.
      </p>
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
        <figcaption className={styles.label}>Query text</figcaption>
        <pre className={styles.raw}>{raw}</pre>
      </figure>
      <div className={styles.actions}>
        <RouterLink to="/explore" variant="primary">
          Start a new query
        </RouterLink>
        <Button
          onPress={() => {
            copy(raw);
          }}
          variant="secondary"
        >
          Copy query text
        </Button>
        {message === null ? null : <span className={styles.copied}>{message}</span>}
      </div>
    </section>
  );
}
