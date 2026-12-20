// Records and lists query runs. docs/query.md (History) describes what a run records.
import type { HistoryEntryView, HistoryPage } from "@airway/contract/api/procedures";
import type { Author } from "@airway/contract/author";
import type { HistoryEntry, ListHistory } from "@airway/contract/notes/api";
import { queryHistory, shortLinks } from "@airway/contract/notes/schema";
import { desc, eq, lt } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { ResultAsync } from "neverthrow";
import {
  ATTR_AIRWAY_CHANNEL,
  ATTR_AIRWAY_HISTORY_ENTRIES,
  ATTR_AIRWAY_HISTORY_ROWS,
  ATTR_AIRWAY_HISTORY_TRUNCATED,
  ATTR_AIRWAY_LINK_CODE,
} from "../attributes.ts";
import { targetOf } from "../links/link-service.ts";
import type { Logger } from "../logger.ts";
import { inSpanAsync } from "../telemetry.ts";

/** The database couldn't be reached, or the statement failed. */
export type StoreError = { kind: "unavailable"; cause: unknown };

export class HistoryStore {
  private readonly log: Logger;

  constructor(
    private readonly db: NodePgDatabase,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "history" });
  }

  private attempt<T>(work: Promise<T>): ResultAsync<T, StoreError> {
    return ResultAsync.fromPromise(work, (cause): StoreError => {
      this.log.error({ err: cause }, "history statement failed");

      return { kind: "unavailable", cause };
    });
  }

  /** Writes one run. Postgres sets the run's time. */
  record(entry: HistoryEntry, author: Author): ResultAsync<void, StoreError> {
    return inSpanAsync("history.record", (span) => {
      span.setAttributes({
        [ATTR_AIRWAY_LINK_CODE]: entry.shortCode,
        [ATTR_AIRWAY_CHANNEL]: author.channel,
        [ATTR_AIRWAY_HISTORY_ROWS]: entry.rowCount,
        [ATTR_AIRWAY_HISTORY_TRUNCATED]: entry.truncated,
      });

      return this.attempt(
        this.db
          .insert(queryHistory)
          .values({
            ...entry,
            authorEmail: author.email,
            authorName: author.name,
            authorChannel: author.channel,
          })
          .then(() => undefined),
      );
    });
  }

  /**
   * Returns up to `limit` runs older than the run `before`, newest first. `before` on the page is
   * the last entry's id when older runs remain. A run whose stored spec no longer parses is left
   * out of the page.
   */
  list({ before, limit }: ListHistory): ResultAsync<HistoryPage, StoreError> {
    const rows = this.db
      .select()
      .from(queryHistory)
      .innerJoin(shortLinks, eq(queryHistory.shortCode, shortLinks.code))
      .where(before === undefined ? undefined : lt(queryHistory.id, before))
      .orderBy(desc(queryHistory.id))
      // One row past the limit shows that older runs remain.
      .limit(limit + 1);

    return inSpanAsync("history.list", (span) =>
      this.attempt(rows.then((found) => found)).map((found) => {
        const page = found.slice(0, limit);
        const entries = page.flatMap(
          ({ query_history: run, short_links: link }): HistoryEntryView[] => {
            const target = targetOf(link);

            return target === undefined
              ? []
              : [
                  {
                    id: run.id,
                    shortCode: run.shortCode,
                    target,
                    author: {
                      email: run.authorEmail,
                      name: run.authorName,
                      channel: run.authorChannel,
                    },
                    ranAt: run.ranAt,
                    rowCount: run.rowCount,
                    truncated: run.truncated,
                  },
                ];
          },
        );

        span.setAttribute(ATTR_AIRWAY_HISTORY_ENTRIES, entries.length);

        return {
          entries,
          before: found.length > limit ? (page.at(-1)?.query_history.id ?? null) : null,
        };
      }),
    );
  }
}
