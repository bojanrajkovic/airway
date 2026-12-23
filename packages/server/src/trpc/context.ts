import type { Author } from "@airway/contract/author";
import type { Context } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { Logger } from "../logger.ts";
import type { FindingsService } from "../findings/findings-service.ts";
import type { RunService } from "../history/run-service.ts";
import type { HistoryStore } from "../history/history-store.ts";
import type { LinkStore } from "../links/link-store.ts";
import type { NotesService } from "../notes/notes-service.ts";
import type { QueryService } from "../query/query-service.ts";
import type { StatusService } from "../status.ts";
import type { SummaryService } from "../trends/summary-service.ts";
import type { WaveformService } from "../waveform/waveform-service.ts";

/** Lists the services that the procedures call. The server passes a `WebChannel`. */
export type ApiServices = {
  query: QueryService;
  runs: RunService;
  links: LinkStore;
  history: HistoryStore;
  notes: NotesService;
  findings: FindingsService;
  status: StatusService;
  summary: SummaryService;
  waveform: WaveformService;
};

/** tRPC passes this to every procedure as `ctx`. */
export type TrpcContext = {
  /** Holds the web channel's services. */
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
  logger: Logger,
  services: ApiServices,
  c: Context<AuthorEnv>,
): TrpcContext {
  return {
    services,
    author: c.var.author,
    signal: c.req.raw.signal,
    log: logger.child({ module: "trpc" }),
  };
}
