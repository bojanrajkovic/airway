import { Channel } from "@airway/contract/author";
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
};

/** Builds every service once from the context's pools, logger, clock, and config. */
export function createServices(ctx: AppContext): Services {
  const runners = {
    [Channel.Web]: new QueryRunner(ctx, "api"),
    [Channel.Mcp]: new QueryRunner(ctx, "agent"),
  };
  const query = (channel: Channel): QueryService =>
    new QueryService(runners[channel], ctx.clock, ctx.config.timeZone);

  return {
    query: { [Channel.Web]: query(Channel.Web), [Channel.Mcp]: query(Channel.Mcp) },
    sql: {
      [Channel.Web]: new SqlService(runners[Channel.Web]),
      [Channel.Mcp]: new SqlService(runners[Channel.Mcp]),
    },
  };
}
