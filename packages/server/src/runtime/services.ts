import { Channel } from "@airway/contract/author";
import { Runs } from "../history/runs.ts";
import { HistoryStore } from "../history/store.ts";
import { ShortLinks } from "../links/short-links.ts";
import { ImportedData } from "../query/imported.ts";
import { QueryService } from "../query/query-service.ts";
import { QueryRunner } from "../query/run.ts";
import { SqlService } from "../sql/sql-service.ts";
import type { AppContext } from "./context.ts";

/**
 * Holds the services that the API's procedures call. A service that runs queries exists once per
 * channel, because web requests use the `api` pool and agent requests use the `agent` pool.
 */
export type Services = {
  query: Record<Channel, QueryService>;
  sql: Record<Channel, SqlService>;
  links: ShortLinks;
  history: HistoryStore;
  /** Reads the device, the night range, and the version for agents. */
  imported: ImportedData;
  /** Runs a query and records it in the history. */
  runs: Runs;
};

/** Builds every service once from the context's pools, logger, clock, and config. */
export function createServices(ctx: AppContext): Services {
  const runners = {
    [Channel.Web]: new QueryRunner(ctx, "api"),
    [Channel.Mcp]: new QueryRunner(ctx, "agent"),
  };
  const query = (channel: Channel): QueryService =>
    new QueryService(runners[channel], ctx.clock, ctx.config.timeZone);

  const queries = {
    query: { [Channel.Web]: query(Channel.Web), [Channel.Mcp]: query(Channel.Mcp) },
    sql: {
      [Channel.Web]: new SqlService(runners[Channel.Web]),
      [Channel.Mcp]: new SqlService(runners[Channel.Mcp]),
    },
  };
  const links = new ShortLinks(ctx.db.write.db, ctx.config.publicUrl, ctx.logger);
  const history = new HistoryStore(ctx.db.write.db, ctx.logger);

  return {
    ...queries,
    links,
    history,
    imported: new ImportedData(runners[Channel.Mcp]),
    runs: new Runs({ ...queries, links, history }),
  };
}
