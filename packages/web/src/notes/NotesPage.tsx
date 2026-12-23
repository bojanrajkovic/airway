import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi, Outlet, useChildMatches, useNavigate } from "@tanstack/react-router";
import { NotesView } from "./NotesView.tsx";
import { createNotesQueries } from "./queries.ts";

const route = getRouteApi("/notes");

/**
 * Renders the notes list for the route's category, beside the open child page. The route's loader
 * has already fetched the list, so the query returns its cached data on the first render.
 */
export function NotesPage(): React.JSX.Element {
  const { api } = route.useRouteContext();
  const { category } = route.useSearch();
  const navigate = useNavigate();
  const notes = useSuspenseQuery(createNotesQueries(api.trpc).list(category)).data;
  const childOpen = useChildMatches().length > 0;

  return (
    <NotesView
      notes={notes}
      category={category}
      onCategoryChange={(next) => {
        // `to: "."` navigates to the current path, so an open child page stays open. `search`
        // copies the current search params, so the `night`, `from`, and `to` params of a new note
        // form stay in the address.
        void navigate({ to: ".", search: (current) => ({ ...current, category: next }) });
      }}
      detail={childOpen ? <Outlet /> : null}
    />
  );
}
