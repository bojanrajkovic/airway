// Computes the /readyz response from the components that report their own readiness.
import type { MigrationNotReady } from "../db/migrate.ts";
import type { DatabaseNotReady, DbModule } from "../db/module.ts";
import type { IngestWorkersNotReady } from "../ingest/workers/pool.ts";
import {
  derivedReasons,
  type DerivedNotReady,
  type IngestLoop,
  type IngestNotReady,
} from "../ingest/services/ingest-loop.ts";

/** Describes one check that hasn't passed. Every reason that /readyz can report is in this union. */
export type NotReady =
  | DatabaseNotReady
  | DerivedNotReady
  | IngestWorkersNotReady
  | MigrationNotReady
  | IngestNotReady;

/**
 * A component that `ReadinessCheck` calls for its /readyz reasons. An empty list means the component
 * is ready. A component returns its own failures as reasons, and sets its own timeout on anything it
 * awaits.
 */
export type ReadinessSource = { notReady: () => NotReady[] | Promise<NotReady[]> };

/**
 * Returns a `ReadinessSource` that checks whether the read server, the one that queries run on,
 * responds. While `loop.queryable()` is true, the source also checks that queries can read the
 * server's derived tables, because a standby can receive them later than the primary. While
 * `loop.queryable()` is false, the source skips that second check, because `loop.notReady()` already
 * returns the reason.
 */
export const readServer = (
  db: Pick<DbModule, "notReady">,
  loop: Pick<IngestLoop, "queryable">,
): ReadinessSource => ({
  notReady: async () => await db.notReady(loop.queryable() ? derivedReasons : () => []),
});

/** The body of the /readyz response. */
export type Readiness = { status: "ready" } | { status: "not_ready"; reasons: NotReady[] };

export class ReadinessCheck {
  constructor(private readonly sources: readonly ReadinessSource[]) {}

  /**
   * Calls every source's `notReady()` and resolves to the /readyz response, with the reasons in the
   * sources' order.
   */
  async check(): Promise<Readiness> {
    const answers = await Promise.all(this.sources.map(async (source) => await source.notReady()));
    const reasons = answers.flat();

    return reasons.length === 0 ? { status: "ready" } : { status: "not_ready", reasons };
  }
}
