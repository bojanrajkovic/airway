import type { BadExploreQuery } from "@airway/contract/query/link";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCopyLink } from "../components/useCopyLink.ts";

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
    <section
      aria-labelledby={titleId}
      className="flex max-w-3xl flex-col gap-2 border-t pt-4"
      role="alert"
    >
      <h2 className="font-medium text-destructive" id={titleId}>
        Couldn’t read this link
      </h2>
      <p>The query in this link has problems, so airway didn’t run it.</p>
      <div className="flex flex-col gap-1">
        <h3 className="text-xs text-muted-foreground">Problems</h3>
        <ul className="divide-y border-y">
          {issues.map(({ path, message }) => (
            <li className="py-2" key={`${path}:${message}`}>
              {path === "" ? null : <code className="font-mono">{path}</code>} {message}
            </li>
          ))}
        </ul>
      </div>
      <figure className="flex flex-col gap-1">
        <figcaption className="text-xs text-muted-foreground">Query text</figcaption>
        <pre className="rounded-lg bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap">
          {raw}
        </pre>
      </figure>
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Link className={buttonVariants()} to="/explore">
          Start a new query
        </Link>
        <Button
          onClick={() => {
            copy(raw);
          }}
          variant="outline"
        >
          Copy query text
        </Button>
        {message === null ? null : <span className="text-xs text-muted-foreground">{message}</span>}
      </div>
    </section>
  );
}
