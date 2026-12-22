// Runs a query for a person or an agent and records it. docs/query.md (History) describes a run.
import type { RunLinks } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import type { Author } from "@airway/contract/author";
import { ShortLinkKind } from "@airway/contract/notes/values";
import type { QuerySpec } from "@airway/contract/query/spec";
import { err, ResultAsync } from "neverthrow";
import type { RunRefused } from "../db/run.ts";
import type { LinkStore } from "../links/link-store.ts";
import type { QueryService } from "../query/query-service.ts";
import type { SqlService } from "../sql/sql-service.ts";
import type { HistoryStore } from "./history-store.ts";

export type RunServiceDependencies = {
  query: Pick<QueryService, "run">;
  sql: Pick<SqlService, "run">;
  links: Pick<LinkStore, "shorten" | "forSpec" | "forSql">;
  history: Pick<HistoryStore, "record">;
};

export class RunService {
  constructor(
    private readonly services: RunServiceDependencies,
    private readonly sqlRowLimit: number,
  ) {}

  /**
   * Stores the spec's short link, runs the spec, and records the run. The recorded row count is the
   * number of groups plus the number of series rows. A run that fails or is cancelled records
   * nothing.
   */
  runSpec(
    spec: QuerySpec,
    author: Author,
    signal: AbortSignal,
  ): ResultAsync<QueryResult & RunLinks, RunRefused> {
    const { query, links, history } = this.services;

    return ResultAsync.fromSafePromise(links.shorten({ kind: ShortLinkKind.Spec, spec })).andThen(
      (shortCode) =>
        ResultAsync.fromSafePromise(query.run(spec, signal)).andThen((outcome) => {
          if (outcome.kind !== "ran") {
            return err(outcome);
          }

          const { result } = outcome;

          return ResultAsync.fromSafePromise(
            history.record(
              {
                shortCode,
                rowCount: result.groups.length + (result.series?.rows.length ?? 0),
                truncated: result.truncated,
              },
              author,
            ),
          ).map(() => ({ ...result, ...links.forSpec(spec, shortCode) }));
        }),
    );
  }

  /**
   * Stores the statement's short link, runs the statement with the service's SQL row limit, and
   * records the run. A run that fails or is cancelled records nothing.
   */
  runSql(
    text: string,
    author: Author,
    signal: AbortSignal,
  ): ResultAsync<SqlResult & Pick<RunLinks, "shortLink">, RunRefused> {
    const { sql, links, history } = this.services;

    return ResultAsync.fromSafePromise(links.shorten({ kind: ShortLinkKind.Sql, text })).andThen(
      (shortCode) =>
        ResultAsync.fromSafePromise(sql.run(text, { cap: this.sqlRowLimit, signal })).andThen(
          (outcome) => {
            if (outcome.kind !== "ran") {
              return err(outcome);
            }

            const { result } = outcome;

            return ResultAsync.fromSafePromise(
              history.record(
                { shortCode, rowCount: result.rows.length, truncated: result.truncated },
                author,
              ),
            ).map(() => ({ ...result, ...links.forSql(shortCode) }));
          },
        ),
    );
  }
}
