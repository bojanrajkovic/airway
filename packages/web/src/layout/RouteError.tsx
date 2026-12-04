import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { ErrorPanel } from "../ui/ErrorPanel.tsx";
import { toPageError } from "../ui/pageError.tsx";

/** Renders the error that a route threw. Retry reloads the route's data and clears the error. */
export function RouteError({ error }: ErrorComponentProps): React.JSX.Element {
  const router = useRouter();

  return <ErrorPanel error={toPageError(error)} onRetry={() => void router.invalidate()} />;
}
