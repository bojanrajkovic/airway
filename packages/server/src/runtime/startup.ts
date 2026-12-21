// Computes the /readyz response from the components that report their own readiness.
import type { MigrationNotReady } from "../db/migrate.ts";
import type { DatabaseNotReady } from "../db/module.ts";
import type { NightPoolNotReady } from "../ingest/night/pool.ts";
import type { IngestNotReady } from "../ingest/services/startup.ts";

/** Describes one check that hasn't passed. Every reason that /readyz can report is in this union. */
export type NotReady = DatabaseNotReady | NightPoolNotReady | MigrationNotReady | IngestNotReady;

/**
 * A component that /readyz asks for the checks it hasn't passed. An empty list means the component
 * is ready. A source turns its own failures into reasons, and sets its own timeout if it waits.
 */
export type ReadinessSource = { notReady: () => NotReady[] | Promise<NotReady[]> };

/** The body of the /readyz response. */
export type Readiness = { status: "ready" } | { status: "not_ready"; reasons: NotReady[] };

export class ReadinessCheck {
  constructor(private readonly sources: readonly ReadinessSource[]) {}

  /** Asks every source, and resolves to the /readyz response with the reasons in the sources' order. */
  async check(): Promise<Readiness> {
    const answers = await Promise.all(this.sources.map(async (source) => await source.notReady()));
    const reasons = answers.flat();

    return reasons.length === 0 ? { status: "ready" } : { status: "not_ready", reasons };
  }
}
