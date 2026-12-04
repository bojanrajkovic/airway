import { createLink } from "@tanstack/react-router";
import { Button } from "./aria/Button.tsx";
import { Link } from "./aria/Link.tsx";
import styles from "./ErrorPanel.module.css";
import { panelText, type PageError } from "./pageError.tsx";

const RouterLink = createLink(Link);

/** Resolves to the error that the panel shows and the handler that Retry calls. */
export type ErrorPanelProps = { error: PageError; onRetry?: () => void };

/**
 * Renders a page error in place of the page, with the error's title as the page's `<h1>`. A
 * failure shows its raw text in a `<pre>` block, and a Retry button when `onRetry` is set. The
 * not-found panel includes a link to Trends.
 */
export function ErrorPanel({ error, onRetry }: ErrorPanelProps): React.JSX.Element {
  const { title, message } = panelText(error);

  return (
    <div
      className={error.kind === "failure" ? styles.failure : styles.panel}
      role={error.kind === "failure" ? "alert" : undefined}
    >
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.message}>{message}</p>
      {error.kind === "failure" ? <pre className={styles.detail}>{error.detail}</pre> : null}
      {error.kind === "failure" && onRetry !== undefined ? (
        <Button onPress={onRetry} variant="secondary">
          Retry
        </Button>
      ) : null}
      {error.kind === "not-found" ? (
        <RouterLink className={styles.link} to="/trends">
          Go to Trends
        </RouterLink>
      ) : null}
    </div>
  );
}
