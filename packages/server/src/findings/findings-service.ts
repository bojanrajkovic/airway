// Saves a builder query as a finding note with a snapshot of its rows, reads a finding, and runs
// its query again. docs/notes.md (Findings) describes the steps.
import { AGENT_CHARACTER_LIMIT } from "@airway/contract/api/agent";
import type { Finding, Note, Snapshot } from "@airway/contract/api/procedures";
import type { QueryResult, ResultColumn } from "@airway/contract/api/query";
import { BUCKET_LABELS, SUMMARY_STEPS } from "@airway/contract/api/summary";
import type { Author, Channel } from "@airway/contract/author";
import type { SaveFinding } from "@airway/contract/notes/api";
import {
  findings,
  findingSnapshots,
  notes,
  type SnapshotResult,
} from "@airway/contract/notes/schema";
import { NoteCategory, ShortLinkKind } from "@airway/contract/notes/values";
import type { QuerySpec } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import { desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { err, ok, ResultAsync, type Result } from "neverthrow";
import {
  ATTR_AIRWAY_CHANNEL,
  ATTR_AIRWAY_DERIVED_VERSION,
  ATTR_AIRWAY_FINDING_ROWS,
  ATTR_AIRWAY_FINDING_SNAPSHOTS,
  ATTR_AIRWAY_FINDING_TRUNCATED,
  ATTR_AIRWAY_NOTE_ID,
} from "../attributes.ts";
import type { LinkError, LinkService } from "../links/link-service.ts";
import type { Logger } from "../logger.ts";
import { describeFailure } from "../notes/notes-service.ts";
import { cutRows, toTable } from "../query/agent-table.ts";
import type { QueryService } from "../query/query-service.ts";
import type { RunError } from "../query/run.ts";
import { inSpanAsync } from "../telemetry.ts";

/** Tells the caller to save a builder query when the short code holds a SQL statement. */
export const SQL_QUERY_MESSAGE =
  "A finding needs a builder query, and this short link holds a SQL statement. Rebuild the query with run_query, then pass its short_link to save_finding.";

/**
 * `invalid` means the short code holds a SQL statement. `not_found` means the short code or the
 * finding's ID is unknown. The other kinds come from the query run, the short link, or a
 * failed write.
 */
export type FindingError =
  | { kind: "invalid"; message: string }
  | { kind: "not_found" }
  | RunError
  | LinkError;

/** Holds a saved finding's note, with the row count and `truncated` flag of its first snapshot. */
export type SavedFinding = { note: Note; rowCount: number; truncated: boolean };

/**
 * Returns the column that contains each bucket's start in the snapshot of a result with a series.
 * For a night, week, or month step, a bucket starts at a date, and the column's label comes from `BUCKET_LABELS`. For any shorter step, a bucket starts at an instant.
 */
function bucketColumn(granularity: Granularity): ResultColumn {
  const step = SUMMARY_STEPS[granularity];

  return step === undefined
    ? { key: "bucket", label: "Time", kind: "timestamp" }
    : { key: "bucket", label: BUCKET_LABELS[step], kind: "date" };
}

/**
 * Converts a builder result to the table that a snapshot stores, and cuts its rows at the row
 * and character limits of an agent result. `toTable` builds the rows. The columns are the result's
 * columns, with the bucket column first when the result has a series.
 */
export function toSnapshotResult(result: QueryResult): SnapshotResult {
  const { rows } = toTable(result);
  const columns =
    result.series === undefined
      ? result.columns
      : [bucketColumn(result.series.granularity), ...result.columns];
  const rest: SnapshotResult = { columns, rows: [], truncated: true };
  const cut = cutRows(rows, AGENT_CHARACTER_LIMIT - JSON.stringify(rest).length);

  return { columns, rows: cut.rows, truncated: cut.truncated || result.truncated };
}

/**
 * Stores a finding's result under the snapshot's `derived_version`. The promise rejects when the
 * insert fails, so call it inside a transaction or wrap it in `ResultAsync.fromPromise`.
 */
export async function writeSnapshot(
  db: Pick<NodePgDatabase, "insert">,
  noteId: number,
  snapshot: Snapshot,
): Promise<void> {
  await db.insert(findingSnapshots).values({ noteId, ...snapshot });
}

type Run = { snapshot: Snapshot; nights: QueryResult["nights"] };

export type FindingsOptions = {
  links: Pick<LinkService, "resolve" | "shorten">;
  query: Record<Channel, Pick<QueryService, "run">>;
  clock: () => Temporal.Instant;
  logger: Logger;
};

export class FindingsService {
  private readonly links: FindingsOptions["links"];
  private readonly query: FindingsOptions["query"];
  private readonly clock: () => Temporal.Instant;
  private readonly log: Logger;

  constructor(
    private readonly db: NodePgDatabase,
    { links, query, clock, logger }: FindingsOptions,
  ) {
    this.links = links;
    this.query = query;
    this.clock = clock;
    this.log = logger.child({ module: "findings" });
  }

  private attempt<T>(work: Promise<T>): ResultAsync<T, FindingError> {
    return ResultAsync.fromPromise(work, (error): FindingError => {
      const { cause, failure } = describeFailure(error);

      this.log.error({ failure }, "findings statement failed");

      return { kind: "unavailable", cause };
    });
  }

  private readonly notFound = (): FindingError => {
    this.log.info("finding not found");

    return { kind: "not_found" };
  };

  /** Returns the builder query stored under `code`. */
  private spec(code: string): ResultAsync<QuerySpec, FindingError> {
    return this.links
      .resolve(code)
      .mapErr((error) => (error.kind === "not_found" ? this.notFound() : error))
      .andThen((target): Result<QuerySpec, FindingError> => {
        if (target.kind === ShortLinkKind.Spec) {
          return ok(target.spec);
        }

        this.log.info({ code }, "finding refused: the short code holds SQL");

        return err({ kind: "invalid", message: SQL_QUERY_MESSAGE });
      });
  }

  /** Runs the query on the channel's pool and returns its snapshot and the nights that it read. */
  private run(
    spec: QuerySpec,
    channel: Channel,
    signal: AbortSignal,
  ): ResultAsync<Run, FindingError> {
    return this.query[channel].run(spec, signal).map(({ result, derivedVersion }) => ({
      snapshot: { derivedVersion, ranAt: this.clock(), result: toSnapshotResult(result) },
      nights: result.nights,
    }));
  }

  /**
   * Saves the builder query under `shortCode` as a finding note with its first snapshot. A
   * `{last: n}` range is replaced with the nights that the run read, and those are the note's
   * nights. The note, the finding, and the snapshot are written in one transaction. A SQL code, an
   * unknown code, or a failed run saves nothing.
   */
  save(
    { shortCode, body }: SaveFinding,
    author: Author,
    signal: AbortSignal,
  ): ResultAsync<SavedFinding, FindingError> {
    return inSpanAsync("findings.save", (span) => {
      span.setAttribute(ATTR_AIRWAY_CHANNEL, author.channel);

      return this.spec(shortCode)
        .andThen((spec) =>
          this.run(spec, author.channel, signal).andThen(({ nights, snapshot }) => {
            const range = { from: nights.from.toString(), to: nights.to.toString() };

            return this.links
              .shorten({ kind: ShortLinkKind.Spec, spec: { ...spec, nights: range } })
              .map((code) => ({ code, nights, snapshot }));
          }),
        )
        .andThen(({ code, nights, snapshot }) =>
          this.attempt(
            this.db.transaction(async (tx) => {
              const [note] = await tx
                .insert(notes)
                .values({
                  firstNight: nights.from,
                  lastNight: nights.from.equals(nights.to) ? null : nights.to,
                  category: NoteCategory.Finding,
                  body,
                  authorEmail: author.email,
                  authorName: author.name,
                  authorChannel: author.channel,
                })
                .returning();
              if (note === undefined) {
                // Throwing rolls the transaction back.
                throw new Error("the note insert returned no row");
              }

              await tx.insert(findings).values({ noteId: note.id, shortCode: code });
              await writeSnapshot(tx, note.id, snapshot);

              return note;
            }),
          ).map((note): SavedFinding => {
            const { rows, truncated } = snapshot.result;

            span.setAttributes({
              [ATTR_AIRWAY_NOTE_ID]: note.id,
              [ATTR_AIRWAY_FINDING_ROWS]: rows.length,
              [ATTR_AIRWAY_FINDING_TRUNCATED]: truncated,
              [ATTR_AIRWAY_DERIVED_VERSION]: snapshot.derivedVersion,
            });

            return { note, rowCount: rows.length, truncated };
          }),
        );
    });
  }

  /**
   * Returns the finding's note, its short code, and its snapshots, newest `derived_version`
   * first. A deleted finding has `deletedAt` set on its note. `get` returns `not_found` for a note
   * in another category, and for a finding without a snapshot, although `save` writes every finding
   * with its first snapshot.
   */
  get(id: number): ResultAsync<Finding, FindingError> {
    return inSpanAsync("findings.get", (span) => {
      span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

      return this.attempt(
        Promise.all([
          this.db
            .select({ note: notes, shortCode: findings.shortCode })
            .from(findings)
            .innerJoin(notes, eq(notes.id, findings.noteId))
            .where(eq(findings.noteId, id)),
          this.db
            .select()
            .from(findingSnapshots)
            .where(eq(findingSnapshots.noteId, id))
            .orderBy(desc(findingSnapshots.derivedVersion)),
        ]),
      ).andThen(([[finding], rows]): Result<Finding, FindingError> => {
        const [newest, ...older] = rows.map(({ derivedVersion, ranAt, result }): Snapshot => ({
          derivedVersion,
          ranAt,
          result,
        }));

        if (finding === undefined || newest === undefined) {
          return err(this.notFound());
        }

        span.setAttribute(ATTR_AIRWAY_FINDING_SNAPSHOTS, rows.length);

        return ok({ ...finding, snapshots: [newest, ...older] });
      });
    });
  }

  /**
   * Runs the finding's query on the channel's pool and returns the result as a snapshot
   * without saving it.
   */
  runNow(id: number, channel: Channel, signal: AbortSignal): ResultAsync<Snapshot, FindingError> {
    return inSpanAsync("findings.runNow", (span) => {
      span.setAttributes({ [ATTR_AIRWAY_NOTE_ID]: id, [ATTR_AIRWAY_CHANNEL]: channel });

      return this.attempt(
        this.db
          .select({ shortCode: findings.shortCode })
          .from(findings)
          .where(eq(findings.noteId, id))
          .then((rows) => rows),
      )
        .andThen(([finding]) =>
          finding === undefined ? err(this.notFound()) : this.spec(finding.shortCode),
        )
        .andThen((spec) => this.run(spec, channel, signal))
        .map(({ snapshot }) => {
          span.setAttributes({
            [ATTR_AIRWAY_FINDING_ROWS]: snapshot.result.rows.length,
            [ATTR_AIRWAY_FINDING_TRUNCATED]: snapshot.result.truncated,
            [ATTR_AIRWAY_DERIVED_VERSION]: snapshot.derivedVersion,
          });

          return snapshot;
        });
    });
  }
}
