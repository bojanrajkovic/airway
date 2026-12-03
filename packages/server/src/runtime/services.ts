import { Channel } from "@airway/contract/author";
import { QueryRunner } from "../query/run.ts";
import { SqlService } from "../sql/sql-service.ts";
import type { AppContext } from "./context.ts";

/**
 * Holds the services that the API's procedures call. A service that runs queries exists once per
 * channel, because web requests use the `api` pool and agent requests use the `agent` pool.
 */
export type Services = {
  sql: Record<Channel, SqlService>;
};

/** Builds every service once from the context's pools and logger. */
export function createServices(ctx: AppContext): Services {
  const runners = {
    [Channel.Web]: new QueryRunner(ctx, "api"),
    [Channel.Mcp]: new QueryRunner(ctx, "agent"),
  };

  return {
    sql: {
      [Channel.Web]: new SqlService(runners[Channel.Web]),
      [Channel.Mcp]: new SqlService(runners[Channel.Mcp]),
    },
  };
}
