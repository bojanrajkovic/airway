import { ShortLinkKind } from "@airway/contract/notes/values";
import { canonicalJson } from "@airway/contract/query/canonical";
import { getRouteApi } from "@tanstack/react-router";
import { ExplorerPage } from "./ExplorerPage.tsx";
import { SqlStatement } from "./SqlStatement.tsx";

const route = getRouteApi("/s/$code");

/**
 * Renders the query that a short link stores. For a builder query, it renders `ExplorerPage`, which
 * runs the query while the URL stays at the short link. For a SQL statement, it renders the `<h1>`
 * and `SqlStatement`.
 */
export function SharedQueryPage(): React.JSX.Element {
  const target = route.useLoaderData();

  return target.kind === ShortLinkKind.Spec ? (
    // The key changes with the query, so React remounts the page and resets the selection.
    <ExplorerPage key={canonicalJson(target.spec)} spec={target.spec} view="builder" />
  ) : (
    <>
      <h1>Explore</h1>
      <SqlStatement text={target.text} />
    </>
  );
}
