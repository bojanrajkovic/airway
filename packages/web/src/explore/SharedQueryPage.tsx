import { ShortLinkKind } from "@airway/contract/notes/values";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { getRouteApi } from "@tanstack/react-router";
import { ExplorerPage } from "./ExplorerPage.tsx";
import { SqlView } from "./SqlView.tsx";

const route = getRouteApi("/s/$code");

/**
 * Renders the query that a short link stores, while the URL stays at the short link. For a builder
 * query, it renders `ExplorerPage`, which runs the query. For a SQL statement, it renders
 * `SqlView`, which runs the statement.
 */
export function SharedQueryPage(): React.JSX.Element {
  const target = route.useLoaderData();

  // Each key changes with the query, so React remounts the page and resets its draft.
  return target.kind === ShortLinkKind.Spec ? (
    <ExplorerPage key={toCanonicalJson(target.spec)} spec={target.spec} />
  ) : (
    <SqlView key={target.text} statement={target.text} />
  );
}
