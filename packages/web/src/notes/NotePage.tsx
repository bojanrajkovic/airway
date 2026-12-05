import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { NoteView } from "./NoteView.tsx";
import { notesQueries } from "./queries.ts";

const route = getRouteApi("/notes/$id");

/** Renders the note that the route's loader fetched. */
export function NotePage(): React.JSX.Element {
  const { api, noteId } = route.useRouteContext();
  const note = useSuspenseQuery(notesQueries(api.trpc).note(noteId)).data;

  return <NoteView note={note} />;
}
