import { createLazyRoute } from "@tanstack/react-router";
import { NotesPage } from "../notes/NotesPage.tsx";

/** Renders /notes, which shows the notes list and the open child page beside it. */
export const NotesRoute = createLazyRoute("/notes")({ component: NotesPage });
