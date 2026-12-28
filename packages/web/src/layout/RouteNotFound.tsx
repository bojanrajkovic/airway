import { useLocation } from "@tanstack/react-router";
import { ErrorPanel } from "../components/ErrorPanel.tsx";

/** Renders the not-found panel for a path that matches no route. */
export function RouteNotFound(): React.JSX.Element {
  const { pathname } = useLocation();

  return <ErrorPanel error={{ kind: "not-found", path: pathname }} />;
}
