import { createLazyRoute } from "@tanstack/react-router";
import { EditNotePage } from "../notes/EditNotePage.tsx";
import { NewNotePage } from "../notes/NewNotePage.tsx";
import { NotePage } from "../notes/NotePage.tsx";
import { NotesPage } from "../notes/NotesPage.tsx";

/** Renders /notes, which shows the notes list and the open child page beside it. */
export const NotesRoute = createLazyRoute("/notes")({ component: NotesPage });

/** Renders /notes/$id, which shows one note. */
export const NoteRoute = createLazyRoute("/notes/$id")({ component: NotePage });

/** Renders /notes/new, which shows the form that adds a note. */
export const NewNoteRoute = createLazyRoute("/notes/new")({ component: NewNotePage });

/** Renders /notes/$id/edit, which shows the form that edits a note. */
export const EditNoteRoute = createLazyRoute("/notes/$id/edit")({ component: EditNotePage });
