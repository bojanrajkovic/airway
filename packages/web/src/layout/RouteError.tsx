import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { ErrorPanel } from "../components/ErrorPanel.tsx";
import { toPageError } from "../components/pageError.tsx";

/** Renders the error that a route threw. Retry reloads the route's data and clears the error. */
export function RouteError({ error }: ErrorComponentProps): React.JSX.Element {
  const router = useRouter();

  return <ErrorPanel error={toPageError(error)} onRetry={() => void router.invalidate()} />;
}
