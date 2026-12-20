import type pg from "pg";
import { IngestModule } from "../../src/ingest/module.ts";
import { Poller } from "../../src/ingest/services/poller.ts";
import { Ingest } from "../../src/ingest/services/startup.ts";
import type { AppContext } from "../../src/runtime/context.ts";

/**
 * Builds an `IngestModule` from `ctx` that writes through `write`, a pool on the test database, and
 * computes nights with `ctx.nightPool`.
 */
export const testIngest = (ctx: AppContext, write: pg.Pool): IngestModule =>
  new IngestModule(ctx, write, ctx.nightPool);

/** Builds a `Poller` that imports with `testIngest`'s importer and reads `ctx.clock`. */
export const testPoller = (ctx: AppContext, write: pg.Pool): Poller =>
  new Poller(ctx.logger, ctx.clock, write, testIngest(ctx, write).importer);

/**
 * Builds an `Ingest` from the rebuilder of one `testIngest` module and a `Poller` that imports with
 * the same module's importer. A rebuild waits up to `lockTimeout` for the advisory lock. The caller
 * calls `start()` on the returned `Ingest`.
 */
export function testIngestLoop(
  ctx: AppContext,
  write: pg.Pool,
  lockTimeout?: Temporal.Duration,
): Ingest {
  const { importer, rebuilder } = testIngest(ctx, write);

  return new Ingest(
    ctx.logger,
    write,
    rebuilder,
    new Poller(ctx.logger, ctx.clock, write, importer),
    lockTimeout,
  );
}
