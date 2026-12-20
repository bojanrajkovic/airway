import { Channel } from "@airway/contract/author";
import { FindingsService } from "../findings/findings-service.ts";
import { RunService } from "../history/run-service.ts";
import { HistoryStore } from "../history/history-store.ts";
import { LinkService } from "../links/link-service.ts";
import { NotesService } from "../notes/notes-service.ts";
import { ImportedNightsService } from "../query/imported-nights-service.ts";
import { QueryService } from "../query/query-service.ts";
import { QueryRunner } from "../query/run.ts";
import { SqlService } from "../sql/sql-service.ts";
import { SummaryService } from "../trends/summary-service.ts";
import { WaveformService } from "../waveform/waveform-service.ts";
import type { AppContext } from "./context.ts";

/**
 * Holds the services that the API's procedures call. A service that runs queries exists once per
 * channel, because web requests use the `api` pool and agent requests use the `agent` pool.
 */
export type Services = {
  query: Record<Channel, QueryService>;
  sql: Record<Channel, SqlService>;
  summary: Record<Channel, SummaryService>;
  waveform: Record<Channel, WaveformService>;
  links: LinkService;
  history: HistoryStore;
  notes: NotesService;
  findings: FindingsService;
  /** Reads the device, the night range, and the version. */
  imported: Record<Channel, ImportedNightsService>;
  /** Runs a query and records it in the history. */
  runs: RunService;
};

/** Builds every service once from the context's pools, logger, clock, and config. */
export function createServices(ctx: AppContext): Services {
  const runners = {
    [Channel.Web]: new QueryRunner(ctx, "api"),
    [Channel.Mcp]: new QueryRunner(ctx, "agent"),
  };
  const query = (channel: Channel): QueryService =>
    new QueryService(runners[channel], ctx.clock, ctx.config.timeZone);

  const summary = (channel: Channel): SummaryService =>
    new SummaryService(runners[channel], {
      publicUrl: ctx.config.publicUrl,
      clock: ctx.clock,
      home: { zone: ctx.config.timeZone, cutoff: ctx.config.dataMissingCutoff },
    });

  const queries = {
    query: { [Channel.Web]: query(Channel.Web), [Channel.Mcp]: query(Channel.Mcp) },
    sql: {
      [Channel.Web]: new SqlService(runners[Channel.Web]),
      [Channel.Mcp]: new SqlService(runners[Channel.Mcp]),
    },
  };
  const links = new LinkService(ctx.db.write.db, ctx.config.publicUrl, ctx.logger);
  const history = new HistoryStore(ctx.db.write.db, ctx.logger);

  return {
    ...queries,
    summary: { [Channel.Web]: summary(Channel.Web), [Channel.Mcp]: summary(Channel.Mcp) },
    links,
    history,
    notes: new NotesService(ctx.db.write.db, {
      logger: ctx.logger,
      timeZone: ctx.config.timeZone,
      publicUrl: ctx.config.publicUrl,
    }),
    findings: new FindingsService(ctx.db.write.db, {
      links,
      query: queries.query,
      clock: ctx.clock,
      logger: ctx.logger,
    }),
    imported: {
      [Channel.Web]: new ImportedNightsService(runners[Channel.Web]),
      [Channel.Mcp]: new ImportedNightsService(runners[Channel.Mcp]),
    },
    waveform: {
      [Channel.Web]: new WaveformService(runners[Channel.Web], ctx),
      [Channel.Mcp]: new WaveformService(runners[Channel.Mcp], ctx),
    },
    runs: new RunService({ ...queries, links, history }),
  };
}
