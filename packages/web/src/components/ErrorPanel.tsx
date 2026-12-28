import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import { getPanelText, type PageError } from "./pageError.tsx";

/** Resolves to the error that the panel shows and the handler that Retry calls. */
type ErrorPanelProps = { error: PageError; onRetry?: () => void };

/**
 * Renders a page error in place of the page, with the error's title as the page's `<h1>`. A
 * failure shows its raw text in a `<pre>` block, and a Retry button when `onRetry` is set. The
 * not-found panel includes a link to Trends.
 */
export function ErrorPanel({ error, onRetry }: ErrorPanelProps): React.JSX.Element {
  const { title, message } = getPanelText(error);

  return (
    <div
      className={`flex flex-col items-start gap-2 py-6 ${error.kind === "failure" ? "max-w-3xl" : "max-w-xl"}`}
      role={error.kind === "failure" ? "alert" : undefined}
    >
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p>{message}</p>
      {error.kind === "failure" ? (
        <pre className="w-full rounded-lg bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
          {error.detail}
        </pre>
      ) : null}
      {error.kind === "failure" && onRetry !== undefined ? (
        <Button onClick={onRetry} variant="outline">
          Retry
        </Button>
      ) : null}
      {error.kind === "not-found" ? (
        <Link className={cn(buttonVariants({ variant: "outline" }))} to="/trends">
          Go to Trends
        </Link>
      ) : null}
    </div>
  );
}
