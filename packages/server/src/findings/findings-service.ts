// Saves a builder query as a finding note with a snapshot of its rows, reads a finding, and runs
// its query again. docs/notes.md (Findings) describes the steps.
import { AGENT_CHARACTER_LIMIT } from "@airway/contract/api/agent";
import type { Finding, Note, Snapshot, SnapshotResult } from "@airway/contract/api/procedures";
import type { QueryResult, ResultColumn } from "@airway/contract/api/query";
import { BUCKET_LABELS, SUMMARY_STEPS } from "@airway/contract/api/summary";
import type { Author } from "@airway/contract/author";
import type { SaveFinding } from "@airway/contract/notes/inputs";
import { NoteCategory, ShortLinkKind } from "@airway/contract/notes/values";
import type { ShortLinkTarget } from "@airway/contract/query/short-code";
import type { QuerySpec } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import { desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  ATTR_AIRWAY_CHANNEL,
  ATTR_AIRWAY_DERIVED_VERSION,
  ATTR_AIRWAY_FINDING_ROWS,
  ATTR_AIRWAY_FINDING_SNAPSHOTS,
  ATTR_AIRWAY_FINDING_TRUNCATED,
  ATTR_AIRWAY_NOTE_ID,
} from "../attributes.ts";
import type { Ran, RunRefused } from "../db/run.ts";
import type { LinkStore } from "../links/link-store.ts";
import type { Logger } from "../logger.ts";
import { toNoteRow } from "../notes/notes-service.ts";
import { findings, findingSnapshots, notes } from "../notes/schema.ts";
import { cutRows, toTable } from "../query/agent-table.ts";
import type { QueryService } from "../query/query-service.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";

/** Tells the caller to save a builder query when the short code holds a SQL statement. */
const SQL_QUERY_MESSAGE =
  "A finding needs a builder query, and this short link holds a SQL statement. Rebuild the query with run_query, then pass its short_link to save_finding.";

/**
 * Reports that the short code holds a SQL statement. `message` tells the caller to rebuild the
 * statement as a builder query.
 */
type FindingInvalid = { kind: "invalid"; message: string };

/** Reports an unknown finding ID or an unknown short code. */
type FindingMissing = { kind: "not_found" };

/**
 * Reports why `save` or `runNow` failed. A `RunRefused` means that the finding's query failed, timed
 * out, or was cancelled.
 */
export type FindingRefused = FindingInvalid | FindingMissing | RunRefused;

/** Holds a saved finding's note, with the row count and `truncated` flag of its first snapshot. */
type FindingSaved = { kind: "saved"; note: Note; rowCount: number; truncated: boolean };

/** Contains the finding that `get` returns. */
type FindingFound = { kind: "found"; finding: Finding };

/**
 * Returns the column that contains each bucket's start in the snapshot of a result with a series.
 * For a night, week, or month step, a bucket starts at a date, and the column's label comes from `BUCKET_LABELS`. For any shorter step, a bucket starts at an instant.
 */
function buildBucketColumn(granularity: Granularity): ResultColumn {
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
      : [buildBucketColumn(result.series.granularity), ...result.columns];
  const rest: SnapshotResult = { columns, rows: [], truncated: true };
  const cut = cutRows(rows, AGENT_CHARACTER_LIMIT - JSON.stringify(rest).length);

  return { columns, rows: cut.rows, truncated: cut.truncated || result.truncated };
}

/** Stores a finding's result under the snapshot's `derived_version`. */
async function writeSnapshot(
  db: Pick<NodePgDatabase, "insert">,
  noteId: number,
  snapshot: Snapshot,
): Promise<void> {
  await db.insert(findingSnapshots).values({ noteId, ...snapshot });
}

type SpecTarget = Extract<ShortLinkTarget, { kind: ShortLinkKind.Spec }>;

type Run = { snapshot: Snapshot; nights: QueryResult["nights"] };

export class FindingsService {
  private readonly log: Logger;

  constructor(
    private readonly db: NodePgDatabase,
    private readonly links: LinkStore,
    private readonly query: QueryService,
    private readonly clock: () => Temporal.Instant,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "FindingsService" });
  }

  /** Logs that the finding or its short code wasn't found, and returns `not_found`. */
  private reportMissing(): FindingMissing {
    this.log.info("finding not found");

    return { kind: "not_found" };
  }

  /**
   * Returns the builder query stored under `code`. When `code` belongs to a SQL statement, logs the
   * failure and returns `invalid`. When `code` is unknown or its stored query no longer parses,
   * logs the failure and returns `not_found`.
   */
  private async getSpecForShortCode(
    code: string,
  ): Promise<SpecTarget | FindingInvalid | FindingMissing> {
    const target = await this.links.resolve(code);

    switch (target.kind) {
      case ShortLinkKind.Spec:
        return target;

      case ShortLinkKind.Sql:
        this.log.info({ code }, "finding refused: the short code holds SQL");

        return { kind: "invalid", message: SQL_QUERY_MESSAGE };

      case "not_found":
        return this.reportMissing();
    }
  }

  /**
   * Runs the query, and returns a snapshot of the result and the nights that the query read. Only
   * `save` stores the snapshot.
   */
  private async takeSnapshot(spec: QuerySpec, signal: AbortSignal): Promise<Ran<Run> | RunRefused> {
    const outcome = await this.query.run(spec, signal);
    if (outcome.kind !== "ran") {
      return outcome;
    }

    const { result, derivedVersion } = outcome;

    return {
      kind: "ran",
      result: {
        snapshot: { derivedVersion, ranAt: this.clock(), result: toSnapshotResult(result) },
        nights: result.nights,
      },
    };
  }

  /**
   * Saves the builder query under `shortCode` as a finding note with its first snapshot. A
   * `{last: n}` range is replaced with the nights that the run read, and those are the note's
   * nights. The note, the finding, and the snapshot are written in one transaction. A SQL code, an
   * unknown code, or a failed run saves nothing.
   */
  @Traced()
  async save(
    { shortCode, body }: SaveFinding,
    author: Author,
    signal: AbortSignal,
  ): Promise<FindingSaved | FindingRefused> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_CHANNEL, author.channel);

    const target = await this.getSpecForShortCode(shortCode);
    if (target.kind !== ShortLinkKind.Spec) {
      return target;
    }

    const ran = await this.takeSnapshot(target.spec, signal);
    if (ran.kind !== "ran") {
      return ran;
    }

    const { nights, snapshot } = ran.result;
    const range = { from: nights.from.toString(), to: nights.to.toString() };
    const code = await this.links.shorten({
      kind: ShortLinkKind.Spec,
      spec: { ...target.spec, nights: range },
    });

    const note = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(notes)
        .values(
          toNoteRow(
            {
              firstNight: nights.from,
              lastNight: nights.from.equals(nights.to) ? null : nights.to,
              category: NoteCategory.Finding,
              body,
            },
            author,
          ),
        )
        .returning();
      if (inserted === undefined) {
        // Throwing rolls the transaction back.
        throw new Error("the note insert returned no row");
      }

      await tx.insert(findings).values({ noteId: inserted.id, shortCode: code });
      await writeSnapshot(tx, inserted.id, snapshot);

      return inserted;
    });

    const { rows, truncated } = snapshot.result;

    span.setAttributes({
      [ATTR_AIRWAY_NOTE_ID]: note.id,
      [ATTR_AIRWAY_FINDING_ROWS]: rows.length,
      [ATTR_AIRWAY_FINDING_TRUNCATED]: truncated,
      [ATTR_AIRWAY_DERIVED_VERSION]: snapshot.derivedVersion,
    });

    return { kind: "saved", note, rowCount: rows.length, truncated };
  }

  /**
   * Returns the finding's note, its short code, and its snapshots, newest `derived_version`
   * first. A deleted finding has `deletedAt` set on its note. `get` returns `not_found` for a note
   * in another category, and for a finding without a snapshot, although `save` writes every finding
   * with its first snapshot.
   */
  @Traced()
  async get(id: number): Promise<FindingFound | FindingMissing> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

    const [[finding], rows] = await Promise.all([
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
    ]);
    const [newest, ...older] = rows.map(({ derivedVersion, ranAt, result }): Snapshot => ({
      derivedVersion,
      ranAt,
      result,
    }));
    if (finding === undefined || newest === undefined) {
      return this.reportMissing();
    }

    span.setAttribute(ATTR_AIRWAY_FINDING_SNAPSHOTS, rows.length);

    return { kind: "found", finding: { ...finding, snapshots: [newest, ...older] } };
  }

  /**
   * Runs the finding's query and returns the result as a snapshot without saving it.
   */
  @Traced()
  async runNow(id: number, signal: AbortSignal): Promise<Ran<Snapshot> | FindingRefused> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_NOTE_ID, id);

    const [finding] = await this.db
      .select({ shortCode: findings.shortCode })
      .from(findings)
      .where(eq(findings.noteId, id));
    if (finding === undefined) {
      return this.reportMissing();
    }

    const target = await this.getSpecForShortCode(finding.shortCode);
    if (target.kind !== ShortLinkKind.Spec) {
      return target;
    }

    const ran = await this.takeSnapshot(target.spec, signal);
    if (ran.kind !== "ran") {
      return ran;
    }

    const { snapshot } = ran.result;

    span.setAttributes({
      [ATTR_AIRWAY_FINDING_ROWS]: snapshot.result.rows.length,
      [ATTR_AIRWAY_FINDING_TRUNCATED]: snapshot.result.truncated,
      [ATTR_AIRWAY_DERIVED_VERSION]: snapshot.derivedVersion,
    });

    return { kind: "ran", result: snapshot };
  }
}
