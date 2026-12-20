import type { Author } from "@airway/contract/author";
import type { Context } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { Logger } from "../logger.ts";
import type { AppContext } from "../runtime/context.ts";
import type { Channel } from "@airway/contract/author";
import type { FindingsService } from "../findings/findings-service.ts";
import type { RunService } from "../history/run-service.ts";
import type { HistoryStore } from "../history/history-store.ts";
import type { LinkService } from "../links/link-service.ts";
import type { NotesService } from "../notes/notes-service.ts";
import type { ImportedNightsService } from "../query/imported-nights-service.ts";
import type { QueryService } from "../query/query-service.ts";
import type { SummaryService } from "../trends/summary-service.ts";
import type { WaveformService } from "../waveform/waveform-service.ts";

/**
 * Lists the service methods that the procedures call. `createServices` returns objects with
 * these methods, and a router test passes fakes.
 */
export type ApiServices = {
  query: Record<Channel, Pick<QueryService, "run" | "rows">>;
  runs: Pick<RunService, "runSpec" | "runSql">;
  links: Pick<LinkService, "resolve">;
  history: Pick<HistoryStore, "list">;
  notes: Pick<NotesService, "list" | "get" | "add" | "update" | "remove" | "restore">;
  findings: Pick<FindingsService, "get" | "runNow">;
  imported: Record<Channel, Pick<ImportedNightsService, "read">>;
  summary: Record<Channel, Pick<SummaryService, "range" | "lastNight" | "settingsChanges">>;
  waveform: Record<Channel, Pick<WaveformService, "night">>;
};

/** tRPC passes this to every procedure as `ctx`. */
export type TrpcContext = {
  app: AppContext;
  services: ApiServices;
  /** requireAuthor sets this to the caller before tRPC runs. */
  author: Author;
  /** Aborts when the client goes away, so long queries can stop. */
  signal: AbortSignal;
  /** The base procedure binds the procedure's path to this logger. */
  log: Logger;
};

/** Builds the tRPC context for a Hono request that requireAuthor has authenticated. */
export function createContext(
  app: AppContext,
  services: ApiServices,
  c: Context<AuthorEnv>,
): TrpcContext {
  return {
    app,
    services,
    author: c.var.author,
    signal: c.req.raw.signal,
    log: app.logger.child({ module: "trpc" }),
  };
}
