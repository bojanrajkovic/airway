import { formatAuthorLabel } from "@airway/contract/author";
import { procedure, router } from "./init.ts";
import { statusRouter } from "./routers/app.ts";
import { findingsRouter } from "./routers/findings.ts";
import { historyRouter } from "./routers/history.ts";
import { linksRouter } from "./routers/links.ts";
import { notesRouter } from "./routers/notes.ts";
import { queryRouter } from "./routers/query.ts";
import { sqlRouter } from "./routers/sql.ts";
import { summaryRouter } from "./routers/summary.ts";
import { waveformRouter } from "./routers/waveform.ts";

export const appRouter = router({
  /** Answers with the caller's label, so a client can check the API and auth end to end. */
  ping: procedure.query(({ ctx }) => ({ author: formatAuthorLabel(ctx.author) })),
  query: queryRouter,
  sql: sqlRouter,
  links: linksRouter,
  history: historyRouter,
  notes: notesRouter,
  findings: findingsRouter,
  summary: summaryRouter,
  app: statusRouter,
  waveform: waveformRouter,
});

/**
 * Describes the API's shape for the web app's tRPC client. The web app imports it as a type, so
 * server code stays out of the web bundle.
 */
export type AppRouter = typeof appRouter;
