// Runs a query for a person or an agent and records it. docs/query.md (History) describes a run.
import { AGENT_ROW_LIMIT } from "@airway/contract/api/agent";
import type { RunLinks } from "@airway/contract/api/procedures";
import { WEB_ROW_LIMIT, type QueryResult } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { Channel, type Author } from "@airway/contract/author";
import { ShortLinkKind } from "@airway/contract/notes/values";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { ResultAsync } from "neverthrow";
import type { LinkError, ShortLinks } from "../links/short-links.ts";
import type { QueryService } from "../query/query-service.ts";
import type { RunError } from "../query/run.ts";
import type { SqlService } from "../sql/sql-service.ts";
import type { HistoryStore } from "./store.ts";

export type RunsError = RunError | LinkError;

/** Caps a SQL result's rows for each channel. */
export const SQL_ROW_LIMITS: Record<Channel, number> = {
  [Channel.Web]: WEB_ROW_LIMIT,
  [Channel.Mcp]: AGENT_ROW_LIMIT,
};

export type RunsServices = {
  query: Record<Channel, Pick<QueryService, "run">>;
  sql: Record<Channel, Pick<SqlService, "run">>;
  links: Pick<ShortLinks, "shorten" | "forSpec" | "forSql">;
  history: Pick<HistoryStore, "record">;
};

export class Runs {
  readonly #services: RunsServices;

  constructor(services: RunsServices) {
    this.#services = services;
  }

  /**
   * Stores the spec's short link, runs the spec on the author's channel, and records the run. The
   * recorded row count is the number of groups plus the number of series rows. A run that fails or
   * is cancelled records nothing.
   */
  runSpec(
    spec: QuerySpec,
    author: Author,
    signal: AbortSignal,
  ): ResultAsync<QueryResult & RunLinks, RunsError> {
    const { query, links, history } = this.#services;

    return links.shorten({ kind: ShortLinkKind.Spec, spec }).andThen((shortCode) =>
      query[author.channel].run(spec, signal).andThen(({ result }) =>
        history
          .record(
            {
              shortCode,
              rowCount: result.groups.length + (result.series?.rows.length ?? 0),
              truncated: result.truncated,
            },
            author,
          )
          .map(() => ({ ...result, ...links.forSpec(spec, shortCode) })),
      ),
    );
  }

  /**
   * Stores the statement's short link, runs it on the author's channel with that channel's row
   * limit, and records the run. A run that fails or is cancelled records nothing.
   */
  runSql(
    text: string,
    author: Author,
    signal: AbortSignal,
  ): ResultAsync<SqlResult & Pick<RunLinks, "shortLink">, RunsError> {
    const { sql, links, history } = this.#services;

    return links
      .shorten({ kind: ShortLinkKind.Sql, text })
      .andThen((shortCode) =>
        sql[author.channel]
          .run(text, { cap: SQL_ROW_LIMITS[author.channel], signal })
          .andThen((result) =>
            history
              .record(
                { shortCode, rowCount: result.rows.length, truncated: result.truncated },
                author,
              )
              .map(() => ({ ...result, ...links.forSql(shortCode) })),
          ),
      );
  }
}
