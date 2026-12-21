import type pg from "pg";
import { IngestModule } from "../../src/ingest/module.ts";
import type { AppContext } from "../../src/runtime/context.ts";

/**
 * Builds an `IngestModule` from `ctx` that writes through `write`, a pool on the test database, and
 * computes nights with `ctx.nightPool`.
 */
export const testIngest = (ctx: AppContext, write: pg.Pool): IngestModule =>
  new IngestModule(ctx, write, ctx.nightPool);
