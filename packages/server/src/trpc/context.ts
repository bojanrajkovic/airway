import type { Author } from "@airway/contract/author";
import type { Context } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { Logger } from "../logger.ts";
import type { CoreModule } from "../runtime/core.ts";
import type { Channel } from "@airway/contract/author";
import type { FindingsService } from "../findings/findings-service.ts";
import type { RunService } from "../history/run-service.ts";
import type { HistoryStore } from "../history/history-store.ts";
import type { LinkStore } from "../links/link-store.ts";
import type { NotesService } from "../notes/notes-service.ts";
import type { ImportedDataService } from "../query/imported-data-service.ts";
import type { QueryService } from "../query/query-service.ts";
import type { SummaryService } from "../trends/summary-service.ts";
import type { WaveformService } from "../waveform/waveform-service.ts";

/**
 * Lists the service methods that the procedures call on one channel's services. `createServices`
 * returns objects with these methods, and a router test passes fakes.
 */
export type ApiServices = {
  query: Pick<QueryService, "run" | "rows">;
  runs: Pick<RunService, "runSpec" | "runSql">;
  links: Pick<LinkStore, "resolve">;
  history: Pick<HistoryStore, "list">;
  notes: Pick<NotesService, "list" | "get" | "add" | "update" | "remove" | "restore">;
  findings: Pick<FindingsService, "get" | "runNow">;
  imported: Pick<ImportedDataService, "read">;
  summary: Pick<SummaryService, "range" | "lastNight" | "settingsChanges">;
  waveform: Pick<WaveformService, "night">;
};

/** tRPC passes this to every procedure as `ctx`. */
export type TrpcContext = {
  /** Holds the config and clock that app.status reads. */
  core: Pick<CoreModule, "config" | "clock">;
  /** Holds the services of the caller's channel. */
  services: ApiServices;
  /** requireAuthor sets this to the caller before tRPC runs. */
  author: Author;
  /** Aborts when the client goes away, so long queries can stop. */
  signal: AbortSignal;
  /** The base procedure binds the procedure's path to this logger. */
  log: Logger;
};

/**
 * Builds the tRPC context for a Hono request that requireAuthor has authenticated, with the services
 * of the caller's channel.
 */
export function createContext(
  core: CoreModule,
  services: Record<Channel, ApiServices>,
  c: Context<AuthorEnv>,
): TrpcContext {
  return {
    core,
    services: services[c.var.author.channel],
    author: c.var.author,
    signal: c.req.raw.signal,
    log: core.logger.child({ module: "trpc" }),
  };
}
