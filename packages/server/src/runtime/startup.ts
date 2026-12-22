// Computes the /readyz response from the components that report their own readiness.
import type { MigrationNotReady } from "../db/migrate.ts";
import type { DatabaseNotReady } from "../db/module.ts";
import type { NightWorkersNotReady } from "../ingest/night/workers.ts";
import type { IngestNotReady } from "../ingest/services/ingest-loop.ts";

/** Describes one check that hasn't passed. Every reason that /readyz can report is in this union. */
export type NotReady = DatabaseNotReady | NightWorkersNotReady | MigrationNotReady | IngestNotReady;

/**
 * A component that `ReadinessCheck` calls for its /readyz reasons. An empty list means the component
 * is ready. A component returns its own failures as reasons, and sets its own timeout on anything it
 * awaits.
 */
export type ReadinessSource = { notReady: () => NotReady[] | Promise<NotReady[]> };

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
