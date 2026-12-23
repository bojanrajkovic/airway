// Computes the /readyz response from the components that report their own readiness.
import type { MigrationNotReady } from "../db/migrate.ts";
import type { DatabaseNotReady, DbModule } from "../db/module.ts";
import type { IngestWorkersNotReady } from "../ingest/workers/pool.ts";
import {
  getDerivedReasons,
  type DerivedNotReady,
  type IngestLoop,
  type IngestNotReady,
} from "../ingest/services/ingest-loop.ts";

/** Describes one check that hasn't passed. Every reason that /readyz can report is in this union. */
type NotReady =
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
type ReadinessSource = { getNotReadyReasons: () => NotReady[] | Promise<NotReady[]> };

/**
 * Returns a `ReadinessSource` that checks whether the read server, the one that queries run on,
 * responds. While `loop.isQueryable()` is true, the source also checks that queries can read the
 * server's derived tables, because a standby can receive them later than the primary. While
 * `loop.isQueryable()` is false, the source skips that second check, because
 * `loop.getNotReadyReasons()` already returns the reason.
 */
export const createReadServerSource = (db: DbModule, loop: IngestLoop): ReadinessSource => ({
  getNotReadyReasons: async () =>
    await db.getNotReadyReasons(loop.isQueryable() ? getDerivedReasons : () => []),
});

/** The body of the /readyz response. */
export type Readiness = { status: "ready" } | { status: "not_ready"; reasons: NotReady[] };

export class ReadinessCheck {
  constructor(private readonly sources: readonly ReadinessSource[]) {}

  /**
   * Calls every source's `getNotReadyReasons()` and resolves to the /readyz response, with the
   * reasons in the sources' order.
   */
  async check(): Promise<Readiness> {
    const answers = await Promise.all(
      this.sources.map(async (source) => await source.getNotReadyReasons()),
    );
    const reasons = answers.flat();

    return reasons.length === 0 ? { status: "ready" } : { status: "not_ready", reasons };
  }
}
